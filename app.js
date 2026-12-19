'use strict';

// ---------- constants & storage ----------
const WORDS_KEY = 'ivp.words.v1';
const SETTINGS_KEY = 'ivp.settings.v1';
const POS = ['noun', 'verb', 'adj', 'adv', 'phrase', 'other'];
const PRON = ['io', 'tu', 'lui', 'noi', 'voi', 'loro'];
const PRON_LABEL = { io: 'io', tu: 'tu', lui: 'lui/lei', noi: 'noi', voi: 'voi', loro: 'loro' };
const DAY = 864e5;
const INTERVALS = [1, 2, 4, 8, 16]; // days per Leitner box 1..5
const SESSION_SIZE = 10;
const CSV_COLUMNS = ['defArticle', 'indefArticle', 'italian', 'russian', 'pos', 'example', ...PRON, 'aux', 'participle'];

function loadJSON(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
let words = loadJSON(WORDS_KEY, []);
let settings = Object.assign({ strict: false }, loadJSON(SETTINGS_KEY, {}));
if (!settings.sort) settings.sort = settings.sortDesc ? 'za' : 'az'; // az, za, new (newest first) or old (oldest first)
const hooks = { changed() {} }; // replaced by the sync code; called after every save
const saveWords = () => { localStorage.setItem(WORDS_KEY, JSON.stringify(words)); hooks.changed(); };
// Words deleted on this device, kept until the server has been told: { id: { t, sent } }
const TOMB_KEY = 'ivp.tomb.v1';
let tombs = loadJSON(TOMB_KEY, {});
function deleteWord(w) {
  words = words.filter(x => x !== w);
  tombs[w.id] = { t: Date.now(), sent: false };
  localStorage.setItem(TOMB_KEY, JSON.stringify(tombs));
  saveWords();
}
// Nouns used to be split into noun-m / noun-f; the article already carries the gender, so they are one type now.
const oldNoun = p => p === 'noun-m' || p === 'noun-f';
if (words.some(w => oldNoun(w.pos))) { words.forEach(w => { if (oldNoun(w.pos)) w.pos = 'noun'; }); saveWords(); }
// Words added before createdAt existed get stand-in dates that keep their library order (oldest first).
function backfillCreated() {
  if (words.every(w => w.createdAt)) return false;
  const base = Date.now() - words.length;
  words.forEach((w, i) => { if (!w.createdAt) { w.createdAt = base + i; w.sv = null; } });
  return true;
}
if (backfillCreated()) saveWords();
const saveSettings = () => localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));

// Per-day answer log ({ 'YYYY-MM-DD': { n, ok } }) for streak and today's count.
// Kept separate from word progress so "Reset progress" does not erase it.
const LOG_KEY = 'ivp.log.v1';
let log = loadJSON(LOG_KEY, {});
// `log` is this device's own answers; `logOthers` is the per-day total from the user's other devices (filled by sync).
const LOG_OTHERS_KEY = 'ivp.logOthers.v1';
let logOthers = loadJSON(LOG_OTHERS_KEY, {});
const dayKey = d => d.toLocaleDateString('en-CA');
const dayStat = k => {
  const a = log[k], b = logOthers[k];
  return a || b ? { n: (a ? a.n : 0) + (b ? b.n : 0), ok: (a ? a.ok : 0) + (b ? b.ok : 0) } : null;
};
function logAnswer(ok) {
  const d = log[dayKey(new Date())] || (log[dayKey(new Date())] = { n: 0, ok: 0 });
  d.n++;
  if (ok) d.ok++;
  localStorage.setItem(LOG_KEY, JSON.stringify(log));
  hooks.changed();
}
function streak() {
  const d = new Date();
  if (!dayStat(dayKey(d))) d.setDate(d.getDate() - 1); // today not practised yet: count back from yesterday
  let n = 0;
  while (dayStat(dayKey(d))) { n++; d.setDate(d.getDate() - 1); }
  return n;
}

// ---------- small helpers ----------
const $ = sel => document.querySelector(sel);

// Two words are the same word when Italian, definite article and Russian match (ignoring case and extra spaces).
const wordKey = w => [w.it, w.defArticle, w.ru].map(s => (s || '').toLowerCase().replace(/\s+/g, ' ').trim()).join('|');

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (v === true) el.setAttribute(k, '');
    else if (v !== false && v != null) el.setAttribute(k, v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid);
  return el;
}

function shuffle(a) {
  a = a.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function speak(text) {
  if (!('speechSynthesis' in window) || !text) return;
  // A lone "è" is read out as "e con accento grave"; say it as plain "e".
  const u = new SpeechSynthesisUtterance(/^\s*è\s*$/i.test(text) ? 'e' : text);
  u.lang = 'it-IT';
  speechSynthesis.cancel();
  speechSynthesis.speak(u);
}
const speakBtn = text => h('button', { class: 'icon-btn', title: 'Pronounce', type: 'button', onclick: () => speak(text) }, '🔊');

// ---------- word helpers ----------
const withArticle = (a, it) => (!a ? it : a.endsWith("'") ? a + it : a + ' ' + it);
const itForms = w => {
  const f = [w.defArticle, w.indefArticle].filter(Boolean).map(a => withArticle(a, w.it));
  return f.length ? f : [w.it];
};
// The voice says the word with its definite article ('il museo'); the indefinite one only when there is no definite.
const itSpoken = w => itForms(w)[0];
// Flashcards show both articles together: 'il / un museo' (or "l'amico / un amico" when the article elides).
function itShown(w) {
  if (!w.defArticle || !w.indefArticle) return itForms(w)[0];
  return (w.defArticle.endsWith("'") || w.indefArticle.endsWith("'"))
    ? itForms(w).join(' / ')
    : w.defArticle + ' / ' + w.indefArticle + ' ' + w.it;
}
const ruList = w => w.ru.split(',').map(s => s.trim()).filter(Boolean);
const conjOf = w => (w.conj && w.conj.presente) || {};
const hasConj = w => w.pos === 'verb' && PRON.some(p => conjOf(w)[p]);

function normIt(s) {
  s = s.normalize('NFC').toLowerCase().replace(/[’`´]/g, "'").replace(/'\s+/g, "'").replace(/\s+/g, ' ').trim();
  if (!settings.strict) s = s.normalize('NFD').replace(/[̀-ͯ]/g, '').normalize('NFC');
  return s;
}
const normRu = s => s.normalize('NFC').toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();

// Verbs with an irregular present tense, plus endings that make compounds irregular too (ottenere, riuscire, raccogliere).
const IRREGULAR_VERBS = new Set(['essere', 'avere', 'andare', 'fare', 'rifare', 'disfare', 'soddisfare', 'dare', 'stare',
  'dire', 'contraddire', 'predire', 'potere', 'volere', 'dovere', 'sapere', 'bere', 'rimanere', 'tacere', 'giacere',
  'morire', 'apparire', 'comparire', 'scomparire', 'parere', 'valere', 'spegnere', 'udire', 'cucire', 'dolere', 'nuocere']);
const IRREGULAR_TAILS = ['venire', 'tenere', 'uscire', 'cogliere', 'togliere', 'scegliere', 'sciogliere', 'salire', 'sedere', 'piacere'];
// Common -ire verbs that add -isc- (capisco); other -ire verbs follow dormire.
const ISC_VERBS = new Set(['capire', 'finire', 'preferire', 'pulire', 'spedire', 'costruire', 'colpire', 'restituire',
  'suggerire', 'unire', 'riunire', 'ubbidire', 'obbedire', 'sparire', 'tradire', 'impedire', 'gestire', 'fornire',
  'guarire', 'ferire', 'garantire', 'definire', 'punire', 'reagire', 'agire', 'chiarire', 'stabilire', 'trasferire',
  'inserire', 'distribuire', 'contribuire', 'attribuire', 'sostituire', 'diminuire', 'istruire', 'favorire',
  'arricchire', 'dimagrire', 'ingrandire', 'impazzire', 'fiorire', 'approfondire', 'condire', 'digerire', 'esaurire',
  'percepire', 'proibire', 'svanire', 'abolire', 'aderire', 'ammonire', 'arrossire', 'ingelosire',
  'interferire', 'partorire', 'sbalordire', 'scolpire', 'smarrire', 'stupire', 'zittire']);
// -iare verbs whose i is stressed keep it in the tu form (scii, invii).
const STRESSED_I = new Set(['sciare', 'inviare', 'rinviare', 'avviare', 'spiare', 'deviare']);
const REFL = ['mi', 'ti', 'si', 'ci', 'vi', 'si'];

// lavarsi -> { base: 'lavare', refl: true }
function verbParts(inf) {
  const s = inf.trim().toLowerCase();
  const m = s.match(/^(.+[aei]r)si$/);
  return m ? { base: m[1] + 'e', refl: true } : { base: s, refl: false };
}
const isIrregular = inf => { const { base } = verbParts(inf); return IRREGULAR_VERBS.has(base) || IRREGULAR_TAILS.some(t => base.endsWith(t)); };
const takesIsc = inf => ISC_VERBS.has(verbParts(inf).base);

// Regular present-tense forms for -are / -ere / -ire verbs, reflexive ones too (best-effort suggestion, user edits).
// Returns null for irregular verbs and for words that aren't an infinitive.
function regularForms(inf, isc = takesIsc(inf)) {
  const { base, refl } = verbParts(inf);
  const m = base.match(/^(.+)(are|ere|ire)$/);
  if (!m || isIrregular(inf)) return null;
  const [, stem, kind] = m;
  const ends = kind === 'ire' && isc ? ['isco', 'isci', 'isce', 'iamo', 'ite', 'iscono'] : {
    are: ['o', 'i', 'a', 'iamo', 'ate', 'ano'],
    ere: ['o', 'i', 'e', 'iamo', 'ete', 'ono'],
    ire: ['o', 'i', 'e', 'iamo', 'ite', 'ono'],
  }[kind];
  const forms = ends.map((end, i) => {
    let st = stem;
    if (kind === 'are' && (i === 1 || i === 3)) {
      if (/[cg]$/.test(st)) st += 'h'; // cercare -> cerchi
      else if (/i$/.test(st) && !(i === 1 && STRESSED_I.has(base))) st = st.slice(0, -1); // mangiare, studiare -> mangi, studi
    }
    return st + end;
  });
  return refl ? forms.map((f, i) => REFL[i] + ' ' + f) : forms;
}

// ---------- passato prossimo ----------
// Stored as w.conj.passato = { aux: 'avere' | 'essere' | 'both', part: 'mangiato' }; the six forms are built from it.
const AUX = ['avere', 'essere', 'both'];
const AUX_LABEL = { avere: 'avere', essere: 'essere', both: 'avere or essere' };
const AUX_FORMS = {
  avere: ['ho', 'hai', 'ha', 'abbiamo', 'avete', 'hanno'],
  essere: ['sono', 'sei', 'è', 'siamo', 'siete', 'sono'],
};
const passatoOf = w => (w.conj && w.conj.passato && w.conj.passato.part ? w.conj.passato : null);
// 'avere', 'a', 'essere/avere', 'entrambi' ... -> 'avere' | 'essere' | 'both' | ''
function normAux(s) {
  s = (s || '').trim().toLowerCase();
  if (!s) return '';
  const a = /\bav|^a$/.test(s), e = /\bes|^e$/.test(s);
  return /both|entramb|\/|\+/.test(s) || (a && e) ? 'both' : a ? 'avere' : e ? 'essere' : '';
}
// With essere the participle agrees: andato/a, andati/e.
function passatoForms(inf, p) {
  if (!p || !p.part) return null;
  const refl = verbParts(inf || '').refl;
  const part = p.part.trim();
  const m = part.match(/^(.+)o$/);
  const agree = i => (m ? m[1] + (i < 3 ? 'o/a' : 'i/e') : part);
  const withEssere = i => (refl ? REFL[i] + ' ' : '') + AUX_FORMS.essere[i] + ' ' + agree(i);
  const withAvere = i => (refl ? REFL[i] + ' ' : '') + AUX_FORMS.avere[i] + ' ' + part;
  return PRON.map((_, i) => (p.aux === 'essere' ? withEssere(i) : p.aux === 'both' ? withAvere(i) + ' / ' + withEssere(i) : withAvere(i)));
}
// Irregular past participles. Keys are endings, so compounds follow (prendere -> preso, so comprendere -> compreso).
const PART_TAILS = {
  essere: 'stato', bere: 'bevuto', fare: 'fatto', rimanere: 'rimasto', venire: 'venuto', morire: 'morto',
  aprire: 'aperto', coprire: 'coperto', offrire: 'offerto', soffrire: 'sofferto', spegnere: 'spento',
  parere: 'parso', valere: 'valso', piacere: 'piaciuto', tacere: 'taciuto', giacere: 'giaciuto',
  cuocere: 'cotto', nuocere: 'nociuto', muovere: 'mosso', cuotere: 'cosso', cutere: 'cusso',
  trarre: 'tratto', porre: 'posto', durre: 'dotto', vedere: 'visto', scrivere: 'scritto', vivere: 'vissuto',
  leggere: 'letto', reggere: 'retto', teggere: 'tetto', struggere: 'strutto', friggere: 'fritto', dirigere: 'diretto',
  giungere: 'giunto', pungere: 'punto', pingere: 'pinto', fingere: 'finto', tingere: 'tinto', stringere: 'stretto',
  piangere: 'pianto', volgere: 'volto', sorgere: 'sorto', porgere: 'porto', accorgere: 'accorto',
  mergere: 'merso', spargere: 'sparso', solvere: 'solto', vincere: 'vinto', mettere: 'messo',
  rendere: 'reso', tendere: 'teso', cendere: 'ceso', fendere: 'feso', pendere: 'peso',
  cidere: 'ciso', ridere: 'riso', videre: 'viso', chiudere: 'chiuso', cludere: 'cluso', ludere: 'luso',
  chiedere: 'chiesto', spondere: 'sposto', scondere: 'scosto', perdere: 'perso', mordere: 'morso',
  correre: 'corso', rompere: 'rotto', nascere: 'nato', conoscere: 'conosciuto', crescere: 'cresciuto',
  primere: 'presso', sumere: 'sunto', sistere: 'sistito',
  scegliere: 'scelto', cogliere: 'colto', togliere: 'tolto', sciogliere: 'sciolto',
};
// Whole verbs only (a "dire" ending would also catch spedire, tradire).
const PART_EXACT = {
  dire: 'detto', contraddire: 'contraddetto', predire: 'predetto', disdire: 'disdetto', benedire: 'benedetto',
  maledire: 'maledetto', apparire: 'apparso', comparire: 'comparso', scomparire: 'scomparso',
  succedere: 'successo', concedere: 'concesso',
};
const PART_TAIL_KEYS = Object.keys(PART_TAILS).sort((a, b) => b.length - a.length);
// Verbs that take essere, and ones that take either. Everything else defaults to avere (reflexive verbs always essere).
const ESSERE_VERBS = new Set(['andare', 'venire', 'arrivare', 'partire', 'entrare', 'uscire', 'riuscire', 'tornare',
  'ritornare', 'restare', 'rimanere', 'stare', 'essere', 'nascere', 'morire', 'diventare', 'divenire', 'cadere',
  'piacere', 'dispiacere', 'sembrare', 'parere', 'succedere', 'accadere', 'capitare', 'costare', 'bastare', 'durare',
  'apparire', 'sparire', 'scomparire', 'esistere', 'fuggire', 'scappare', 'dimagrire', 'ingrassare', 'invecchiare',
  'svenire', 'avvenire', 'intervenire', 'emergere', 'evadere']);
const BOTH_VERBS = new Set(['correre', 'salire', 'scendere', 'cominciare', 'iniziare', 'finire', 'passare', 'cambiare',
  'crescere', 'vivere', 'aumentare', 'diminuire', 'mancare', 'servire', 'guarire', 'migliorare', 'peggiorare',
  'continuare', 'saltare', 'volare', 'suonare']);
const guessAux = inf => { const { base, refl } = verbParts(inf); return refl || ESSERE_VERBS.has(base) ? 'essere' : BOTH_VERBS.has(base) ? 'both' : 'avere'; };

// Past participle suggestion: known irregular ones, otherwise -ato / -uto / -ito. Null when it isn't an infinitive.
function guessParticiple(inf) {
  const { base } = verbParts(inf);
  if (PART_EXACT[base]) return PART_EXACT[base];
  const tail = PART_TAIL_KEYS.find(t => base.endsWith(t));
  if (tail) return base.slice(0, -tail.length) + PART_TAILS[tail];
  const m = base.match(/^(.+)(are|ere|ire)$/);
  return m ? m[1] + { are: 'ato', ere: 'uto', ire: 'ito' }[m[2]] : null;
}

// ---------- spaced repetition ----------
const srsGet = (w, k) => w.srs && w.srs[k];

function grade(w, k, ok) {
  w.srs = w.srs || {};
  const e = w.srs[k] || { box: 1, due: 0 };
  e.box = ok ? Math.min(e.box + 1, 5) : 1;
  e.due = Date.now() + INTERVALS[e.box - 1] * DAY;
  w.srs[k] = e;
  w.updatedAt = Date.now();
}

function keysOf(item) {
  return item.k === 'table' ? PRON.filter(p => conjOf(item.w)[p]).map(p => 'conj-' + p) : [item.k];
}

function status(item) {
  const es = keysOf(item).map(k => srsGet(item.w, k));
  if (es.every(e => !e)) return 'new';
  return es.some(e => !e || e.due <= Date.now()) ? 'due' : 'later';
}

function itemsFor(mode, dir) {
  if (mode === 'conj') {
    return words.flatMap(w => (w.pos === 'verb' ? PRON.filter(p => conjOf(w)[p]).map(p => ({ w, k: 'conj-' + p, p })) : []));
  }
  if (mode === 'table') return words.filter(hasConj).map(w => ({ w, k: 'table' }));
  const dirs = dir === 'mixed' ? ['ru-it', 'it-ru'] : [dir];
  return words.flatMap(w => dirs.map(k => ({ w, k })));
}

// When a word was last answered: grade() sets due = answer time + box interval.
function lastSeen(item) {
  return Math.min(...keysOf(item).map(k => {
    const e = srsGet(item.w, k);
    return e ? e.due - INTERVALS[e.box - 1] * DAY : 0;
  }));
}

function buildQueue(items, mode, max = SESSION_SIZE) {
  // Flashcards / typing: a word shows up at most once per session, even in Mixed direction.
  const oneWord = mode === 'flash' || mode === 'type';
  const taken = new Set();
  const take = (list, n) => {
    const out = [];
    for (const i of list) {
      if (out.length >= n) break;
      const key = oneWord ? i.w.id : i;
      if (taken.has(key)) continue;
      taken.add(key);
      out.push(i);
    }
    return out;
  };
  const due = shuffle(items.filter(i => status(i) === 'due'));
  const newAll = shuffle(items.filter(i => status(i) === 'new'));
  // Half the session is kept for new words so a backlog of due words can't push them out;
  // leftover slots go to whichever group has more.
  const reserved = take(newAll, Math.ceil(max / 2));
  const dueTaken = take(due, max - reserved.length);
  const extraNew = take(newAll, max - reserved.length - dueTaken.length);
  const queue = shuffle(dueTaken.concat(reserved, extraNew));
  if (queue.length || !items.length) return queue;
  // Nothing due or new: extra practice, words not seen for the longest time first.
  const sorted = shuffle(items).sort((a, b) => lastSeen(a) - lastSeen(b));
  return take(sorted, max).map(i => ({ ...i, extra: true }));
}

// ---------- theme ----------
// Follows the device until the user picks Light or Dark in Settings.
const currentTheme = () => settings.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
const applyTheme = () => { document.documentElement.dataset.theme = currentTheme(); };
applyTheme();

// ---------- navigation ----------
const views = { library: renderLibrary, train: renderTrain, settings: renderSettings };

let currentView = 'library';
function show(view) {
  if (!authSession) return showLogin();
  currentView = view;
  $('#view-login').hidden = true;
  $('nav').hidden = false;
  for (const name of Object.keys(views)) $('#view-' + name).hidden = name !== view;
  document.querySelectorAll('nav button').forEach(b => b.classList.toggle('active', b.dataset.view === view));
  views[view]();
}
document.querySelectorAll('nav button').forEach(b => b.addEventListener('click', () => show(b.dataset.view)));

// The Library toolbar sticks just below the header, so it needs the header's height.
const syncHeaderHeight = () => document.documentElement.style.setProperty('--header-h', document.querySelector('header').offsetHeight + 'px');
syncHeaderHeight();
window.addEventListener('resize', syncHeaderHeight);

// ---------- library ----------
const lib = { q: '', pos: '' };
// Library filter chips: words without an article ('other') are listed with the nouns.
const LIB_GROUPS = [
  ['', 'All', () => true],
  ['noun', 'Nouns', w => w.pos === 'noun' || w.pos === 'other'],
  ['verb', 'Verbs', w => w.pos === 'verb'],
  ['adj', 'Adjectives', w => w.pos === 'adj'],
  ['adv', 'Adverbs', w => w.pos === 'adv'],
  ['phrase', 'Phrases', w => w.pos === 'phrase'],
];

// [mode, button text, calendar icon after the text, tooltip]; the button cycles through these
const SORTS = [
  ['az', 'A→Z', false, 'Sorted A to Z'],
  ['za', 'Z→A', false, 'Sorted Z to A'],
  ['new', '↓', true, 'Newest added first'],
  ['old', '↑', true, 'Oldest added first'],
];
const sortInfo = () => SORTS.find(x => x[0] === settings.sort) || SORTS[0];
// Same outline style as the tab-bar icons (static markup, no user data).
const calendarIcon = () => {
  const t = document.createElement('template');
  t.innerHTML = '<svg class="cal" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>';
  return t.content.firstChild;
};
const drawSort = btn => {
  const [, text, cal, tip] = sortInfo();
  btn.replaceChildren(text, ...(cal ? [calendarIcon()] : []));
  btn.title = tip;
};

function renderLibrary() {
  const root = $('#view-library');
  root.replaceChildren();
  const list = h('div');
  const chips = h('div', { class: 'chips' });

  const sortBtn = h('button', {
    class: 'btn secondary sort-btn',
    onclick: () => {
      settings.sort = SORTS[(SORTS.indexOf(sortInfo()) + 1) % SORTS.length][0];
      saveSettings();
      drawSort(sortBtn);
      refresh();
    },
  });
  drawSort(sortBtn);

  // Sorted once per render (words only change through the editor, which re-renders);
  // typing in Search or tapping a chip just filters this list.
  const sorted = words
    .map(w => ({ w, hay: (w.it + ' ' + w.ru).toLowerCase() }))
    .sort((a, b) => a.w.it.localeCompare(b.w.it, 'it'));
  const counts = LIB_GROUPS.map(([, , test]) => words.filter(test).length);

  const drawChips = () => chips.replaceChildren(...LIB_GROUPS.map(([key, label], i) =>
    h('button', {
      class: 'chip' + (lib.pos === key ? ' active' : ''),
      onclick: () => { lib.pos = key; drawChips(); refresh(); },
    }, `${label} (${counts[i]})`)));

  const refresh = () => {
    const q = lib.q.toLowerCase();
    const test = LIB_GROUPS.find(g => g[0] === lib.pos)[2];
    const shown = sorted.filter(s => test(s.w) && (!q || s.hay.includes(q))).map(s => s.w);
    if (settings.sort === 'za') shown.reverse();
    else if (settings.sort === 'new' || settings.sort === 'old') {
      shown.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0)); // stable, so ties stay alphabetical
      if (settings.sort === 'new') shown.reverse();
    }
    list.replaceChildren(
      ...(shown.length ? shown.map(wordRow) : [h('p', { class: 'muted' }, words.length ? 'No matches.' : 'No words yet. Add one or import a CSV in Settings.')])
    );
  };

  // Custom clear (×) button: iOS Safari / Firefox don't draw the native one on type="search".
  const search = h('input', {
    type: 'search', placeholder: 'Search…', value: lib.q,
    oninput: e => { lib.q = e.target.value; clearBtn.hidden = !lib.q; refresh(); },
  });
  const clearBtn = h('button', {
    type: 'button', class: 'search-clear', 'aria-label': 'Clear search', hidden: !lib.q,
    // keep focus (and the mobile keyboard) on the field when tapping ×
    onpointerdown: e => e.preventDefault(),
    onclick: () => { search.value = lib.q = ''; clearBtn.hidden = true; search.focus(); refresh(); },
  });
  // a drawn X instead of the "×" character, which fonts place off-centre
  clearBtn.innerHTML = '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="10"/><path d="M6.5 6.5l7 7M13.5 6.5l-7 7"/></svg>';

  root.append(
    h('div', { class: 'lib-top' },
      h('div', { class: 'row' },
        h('div', { class: 'search-wrap' }, search, clearBtn),
        sortBtn,
        h('button', { class: 'btn add-btn', onclick: () => openEditor() }, '+ Add')
      ),
      chips
    ),
    list
  );
  drawChips();
  refresh();
}

const openVerbs = new Set();

function wordRow(w) {
  const art = [w.defArticle, w.indefArticle].filter(Boolean).join(' / ');
  const expandable = hasConj(w) || (w.pos === 'verb' && !!passatoOf(w));
  const open = expandable && openVerbs.has(w.id);
  const row = h('div', { class: 'word' },
    h('div', { class: 'main' },
      h('div', null,
        art ? h('span', { class: 'art' }, art + ' ') : null,
        h('span', { class: 'it' }, w.it),
        h('span', { class: 'badge' }, w.pos)),
      h('div', { class: 'muted' }, w.ru),
      w.example ? h('div', { class: 'muted example' }, w.example) : null,
      expandable ? h('button', {
        class: 'conj-toggle',
        title: open ? 'Hide conjugation' : 'Show conjugation',
        onclick: () => {
          if (openVerbs.has(w.id)) openVerbs.delete(w.id); else openVerbs.add(w.id);
          row.replaceWith(wordRow(w));
        },
      }, open ? '▾' : '▸') : null),
    speakBtn(itSpoken(w)),
    h('button', { class: 'icon-btn', title: 'Edit', onclick: () => openEditor(w) }, '✏️'),
    open ? h('div', { class: 'conj-list' }, ...conjRows(w)) : null);
  return row;
}

// Library verb dropdown: present forms, then the passato prossimo (helper verb + forms).
function conjRows(w) {
  const pres = PRON.filter(p => conjOf(w)[p]);
  const rows = pres.flatMap(p => [
    h('span', { class: 'hl' }, PRON_LABEL[p]),
    h('span', null, conjOf(w)[p]),
    speakBtn(conjOf(w)[p]),
  ]);
  const pp = passatoOf(w);
  if (!pp) return rows;
  // Spoken without the gender endings and only the first helper: "sono andato", not "sono andato slash a".
  const say = s => s.split(' / ')[0].replace(/([^\s/])\/\S+/g, '$1');
  return [
    ...(pres.length ? [h('div', { class: 'conj-head' }, 'Presente')] : []),
    ...rows,
    h('div', { class: 'conj-head' }, 'Passato prossimo · ', h('span', { class: 'aux' }, AUX_LABEL[pp.aux] || 'avere')),
    ...passatoForms(w.it, pp).flatMap((f, i) => [
      h('span', { class: 'hl' }, PRON_LABEL[PRON[i]]),
      h('span', null, f),
      speakBtn(say(f)),
    ]),
  ];
}

function openEditor(existing) {
  const w = existing || { pos: 'noun' };
  const conj = conjOf(w);
  const f = {};
  const field = (name, label, attrs = {}) => {
    f[name] = h('input', Object.assign({ value: w[name] ?? '' }, attrs));
    return [h('label', { id: 'lbl-' + name }, label), f[name]];
  };

  f.pos = h('select', { onchange: syncVerb }, POS.map(p => h('option', { value: p, selected: w.pos === p }, p)));
  const conjInputs = {};
  const iscBox = h('input', { type: 'checkbox', onchange: () => { iscTouched = true; } });
  const iscRow = h('label', { class: 'row' }, iscBox, h('span', null, 'Adds -isc- (capisco, finisco)'));
  const conjBox = h('fieldset', null,
    h('legend', { class: 'muted' }, 'Present simple (presente)'),
    h('div', { class: 'conj-grid' },
      PRON.flatMap(p => {
        conjInputs[p] = h('input', { value: conj[p] ?? '', autocapitalize: 'off' });
        return [h('label', null, PRON_LABEL[p]), conjInputs[p], h('span')];
      })),
    iscRow,
    h('div', { class: 'row' },
      h('button', {
        class: 'btn secondary', type: 'button',
        onclick: () => {
          const inf = f.it.value.trim();
          if (inf && isIrregular(inf)) return alert(`"${inf}" is irregular. Please type its forms by hand.`);
          const forms = regularForms(inf, iscBox.checked);
          if (!forms) return alert('Enter the infinitive first (ending in -are, -ere, -ire, or -arsi, -ersi, -irsi).');
          PRON.forEach((p, i) => { conjInputs[p].value = forms[i]; });
        },
      }, 'Autofill regular'),
      h('span', { class: 'muted' }, 'Check the forms before saving.')));
  const pp0 = passatoOf(w);
  const auxSel = h('select', { onchange: showPassato },
    AUX.map(a => h('option', { value: a, selected: (pp0 ? pp0.aux : 'avere') === a }, AUX_LABEL[a])));
  const partIn = h('input', { value: pp0 ? pp0.part : '', autocapitalize: 'off', placeholder: 'mangiato', oninput: showPassato });
  const ppPreview = h('div', { class: 'muted pp-preview' });
  function showPassato() {
    const forms = passatoForms(f.it.value, { aux: auxSel.value, part: partIn.value });
    ppPreview.textContent = forms ? forms.join(', ') : '';
  }
  const passatoBox = h('fieldset', null,
    h('legend', { class: 'muted' }, 'Past tense (passato prossimo)'),
    h('label', null, 'Helper verb'), auxSel,
    h('label', null, 'Past participle'), partIn,
    ppPreview,
    h('div', { class: 'row' },
      h('button', {
        class: 'btn secondary', type: 'button',
        onclick: () => {
          const inf = f.it.value.trim();
          const part = inf && guessParticiple(inf);
          if (!part) return alert('Enter the infinitive first (ending in -are, -ere, -ire, or -arsi, -ersi, -irsi).');
          partIn.value = part;
          auxSel.value = guessAux(inf);
          showPassato();
        },
      }, 'Autofill'),
      h('span', { class: 'muted' }, 'Check the participle and helper verb before saving.')));
  // Ticked automatically for known -isc- verbs until the user changes it by hand.
  let iscTouched = false;
  function syncIsc() {
    const base = verbParts(f.it.value).base;
    iscRow.hidden = !/ire$/.test(base);
    if (!iscTouched) iscBox.checked = takesIsc(f.it.value) || /isco$/.test(conj.io || '');
  }

  function syncVerb() {
    conjBox.hidden = f.pos.value !== 'verb';
    passatoBox.hidden = f.pos.value !== 'verb';
    dlg.querySelector('#article-fields').hidden = !f.pos.value.startsWith('noun');
    dlg.querySelector('#example-fields').hidden = f.pos.value === 'phrase';
    // "without article" only makes sense for nouns and other (article-less) words
    const plain = f.pos.value.startsWith('noun') || f.pos.value === 'other';
    dlg.querySelector('#lbl-it').textContent = plain ? 'Italian (without article)' : 'Italian';
  }

  const dlg = h('dialog');
  const form = h('form', {
    method: 'dialog',
    onsubmit: e => {
      e.preventDefault();
      const it = f.it.value.trim();
      const ru = f.ru.value.trim();
      if (!it || !ru) return alert('Italian and Russian are required.');
      const isNoun = f.pos.value.startsWith('noun');
      const data = {
        it, ru,
        pos: f.pos.value,
        defArticle: isNoun ? f.defArticle.value.trim().toLowerCase() : '',
        indefArticle: isNoun ? f.indefArticle.value.trim().toLowerCase() : '',
        example: f.example.value.trim(),
      };
      const forms = {};
      if (data.pos === 'verb') PRON.forEach(p => { const v = conjInputs[p].value.trim(); if (v) forms[p] = v; });
      // Keep any other tenses the word has; replace presente and passato with what the form shows.
      const conj = Object.assign({}, existing && existing.conj);
      delete conj.presente; delete conj.passato;
      if (Object.keys(forms).length) conj.presente = forms;
      const part = partIn.value.trim();
      if (data.pos === 'verb' && part) conj.passato = { aux: auxSel.value, part };
      data.conj = Object.keys(conj).length ? conj : undefined;
      if (existing) Object.assign(existing, data);
      else words.push({ id: crypto.randomUUID(), srs: {}, createdAt: Date.now(), ...data });
      (existing || words[words.length - 1]).updatedAt = Date.now();
      saveWords();
      dlg.close();
      renderLibrary();
    },
  },
    h('button', { class: 'close-x', type: 'button', title: 'Cancel', 'aria-label': 'Cancel', onclick: () => dlg.close() }, '✕'),
    h('h2', null, existing ? 'Edit word' : 'Add word'),
    h('label', null, 'Type'), f.pos,
    field('it', 'Italian (without article)', { required: true, autocapitalize: 'off' }),
    field('ru', 'Russian (separate translations with commas)', { required: true }),
    h('div', { id: 'article-fields' },
      field('defArticle', 'Definite article (il, lo, la, l\', i, gli, le)', { list: 'dl-def', autocapitalize: 'off' }),
      field('indefArticle', 'Indefinite article (un, uno, una, un\')', { list: 'dl-indef', autocapitalize: 'off' })),
    h('div', { id: 'example-fields' }, field('example', 'Example sentence')),
    conjBox,
    passatoBox,
    h('div', { class: 'row' },
      existing ? h('button', {
        class: 'btn danger', type: 'button',
        onclick: () => {
          if (!confirm(`Delete "${existing.it}"?`)) return;
          deleteWord(existing);
          dlg.close();
          renderLibrary();
        },
      }, 'Delete') : null,
      h('button', { class: 'btn secondary', type: 'button', onclick: () => dlg.close() }, 'Cancel'),
      h('button', { class: 'btn', type: 'submit' }, 'Save')));

  dlg.append(form);
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  f.it.addEventListener('input', syncIsc);
  f.it.addEventListener('input', showPassato); // reflexive verbs show mi sono ...
  syncIsc();
  syncVerb();
  showPassato();
  dlg.showModal();
}

// ---------- training ----------
const TABLE_COUNTS = [3, 5, 10, 15];
const trainPrefs = { mode: 'flash', dir: 'mixed', count: 10 };
let session = null;

const MODES = [
  ['flash', 'Flashcards'],
  ['type', 'Type the answer'],
  ['conj', 'Verb conjugation: one form'],
  ['table', 'Verb conjugation: full table'],
];

// Word-type chips for Flashcards / Type the answer: the Library groups minus "All".
// settings.practiceOff lists the groups switched off, so every type starts on.
const PRACTICE_GROUPS = LIB_GROUPS.slice(1);
const isWordMode = mode => mode === 'flash' || mode === 'type';
// Phrases can't be typed reliably, so they only appear in flashcards.
const practiceGroups = mode => PRACTICE_GROUPS.filter(g => mode !== 'type' || g[0] !== 'phrase');
const practiceOn = mode => practiceGroups(mode).filter(g => !(settings.practiceOff || []).includes(g[0]));

function modeItems(mode, dir) {
  const items = itemsFor(isWordMode(mode) ? 'words' : mode, dir);
  if (!isWordMode(mode)) return items;
  const tests = practiceOn(mode).map(g => g[2]);
  return items.filter(i => tests.some(t => t(i.w)));
}

function renderTrain() {
  const root = $('#view-train');
  root.replaceChildren();
  if (session) return renderCard();

  const dirBox = h('div', null,
    h('label', { class: 'muted' }, 'Direction'),
    h('select', { onchange: e => { trainPrefs.dir = e.target.value; } },
      [['mixed', 'Mixed'], ['ru-it', 'Russian → Italian'], ['it-ru', 'Italian → Russian']]
        .map(([v, t]) => h('option', { value: v, selected: trainPrefs.dir === v }, t))));
  const countBox = h('div', null,
    h('label', { class: 'muted' }, 'Number of verbs'),
    h('select', { onchange: e => { trainPrefs.count = Number(e.target.value); } },
      TABLE_COUNTS.map(n => h('option', { value: n, selected: trainPrefs.count === n }, `${n} verbs`))));
  const chips = h('div', { class: 'chips' });
  const typeBox = h('div', null, h('label', { class: 'muted' }, 'Word types'), chips);
  const drawChips = () => {
    const off = settings.practiceOff || [];
    chips.replaceChildren(...practiceGroups(trainPrefs.mode).map(([key, label, test]) =>
      h('button', {
        class: 'chip' + (off.includes(key) ? '' : ' active'),
        onclick: () => {
          settings.practiceOff = off.includes(key) ? off.filter(k => k !== key) : [...off, key];
          saveSettings();
          drawChips();
        },
      }, `${label} (${words.filter(test).length})`)));
  };
  // Direction and word types only apply to word modes; the verb count only to the full table.
  const syncOpts = () => {
    dirBox.hidden = typeBox.hidden = !isWordMode(trainPrefs.mode);
    countBox.hidden = trainPrefs.mode !== 'table';
    drawChips();
  };

  root.append(
    h('h2', null, 'Practice'),
    h('label', { class: 'muted' }, 'Mode'),
    h('select', { onchange: e => { trainPrefs.mode = e.target.value; syncOpts(); } },
      MODES.map(([v, t]) => h('option', { value: v, selected: trainPrefs.mode === v }, t))),
    dirBox,
    typeBox,
    countBox,
    h('div', { class: 'row' }, h('button', { class: 'btn', onclick: startSession }, 'Start')));
  syncOpts();
}

function startSession() {
  const wordMode = isWordMode(trainPrefs.mode);
  if (wordMode && !practiceOn(trainPrefs.mode).length) return alert('Pick at least one word type.');
  const size = trainPrefs.mode === 'table' ? trainPrefs.count : SESSION_SIZE;
  const queue = buildQueue(modeItems(trainPrefs.mode, trainPrefs.dir), trainPrefs.mode, size);
  if (!queue.length) {
    const needsVerbs = trainPrefs.mode === 'conj' || trainPrefs.mode === 'table';
    return alert(words.length
      ? needsVerbs ? 'No verbs with conjugation forms yet. Add a verb and fill in its forms.'
        : wordMode ? 'No words of the chosen types yet. Turn on more word types or add words.' : 'Nothing to practise yet.'
      : 'Add some words first.');
  }
  session = { mode: trainPrefs.mode, queue, idx: 0, correct: 0, total: 0 };
  renderTrain();
}

function endSession() {
  session = null;
  renderTrain();
}

function finish(item, results) {
  // results: { key: bool } - graded once per item; retries are not graded again
  const ok = Object.values(results).every(Boolean);
  if (!item.isRetry) {
    // Extra practice (nothing was due): right answers leave the schedule alone, wrong ones still reset the card.
    for (const [k, v] of Object.entries(results)) if (!item.extra || !v) grade(item.w, k, v);
    saveWords();
    logAnswer(ok);
    session.total++;
    if (ok) session.correct++;
    // Wrong answers come back at the end of the session, except in the verb conjugation modes.
    if (!ok && session.mode !== 'conj' && session.mode !== 'table') session.queue.push({ ...item, isRetry: true });
  }
  session.idx++;
}

function progressBar() {
  return h('div', { class: 'row' },
    h('span', { class: 'muted' }, `${Math.min(session.idx + 1, session.queue.length)} / ${session.queue.length}`),
    h('button', { class: 'btn secondary', onclick: endSession }, 'Quit'));
}

function renderCard() {
  const root = $('#view-train');
  root.replaceChildren();
  const item = session.queue[session.idx];
  if (!item) {
    root.append(
      h('div', { class: 'card' },
        h('div', { class: 'big' }, 'Done!'),
        h('div', { class: 'sub' }, `${session.correct} of ${session.total} correct first time`),
        session.queue.some(i => i.extra) ? h('div', { class: 'sub' }, 'Extra practice: correct answers did not change your schedule.') : null),
      h('div', { class: 'row' },
        h('button', { class: 'btn secondary', onclick: endSession }, 'Back'),
        h('button', { class: 'btn', onclick: () => { session = null; startSession(); } }, 'Practice more')));
    return;
  }
  root.append(progressBar());
  const next = () => renderCard();
  if (session.mode === 'flash') flashCard(root, item, next);
  else if (session.mode === 'type') typeCard(root, item, next);
  else if (session.mode === 'conj') conjCard(root, item, next);
  else tableCard(root, item, next);
}

function prompt(item) {
  const w = item.w;
  return item.k === 'ru-it' ? w.ru : itForms(w)[0];
}
function answer(item) {
  const w = item.w;
  return item.k === 'ru-it' ? itForms(w).join('  /  ') : w.ru;
}
const typeLabel = w => (w.pos.startsWith('noun') ? 'noun' : w.pos);

function extras(w) {
  return [w.example ? h('div', { class: 'sub' }, w.example) : null, h('div', { class: 'sub' }, typeLabel(w))];
}

function flashCard(root, item, next) {
  const w = item.w;
  const inner = h('div', { class: 'flip-inner' },
    h('div', { class: 'face front' },
      h('div', { class: 'big' }, item.k === 'ru-it' ? w.ru : itShown(w), item.k === 'it-ru' ? speakBtn(itSpoken(w)) : null),
      h('div', { class: 'sub' }, typeLabel(w))),
    h('div', { class: 'face back' },
      h('div', { class: 'big' }, item.k === 'ru-it' ? itShown(w) : w.ru, item.k === 'ru-it' ? speakBtn(itSpoken(w)) : null),
      extras(w)));
  const flip = h('div', { class: 'flip' }, inner);
  const grading = h('div', { class: 'row center', hidden: true },
    h('button', { class: 'btn dunno', onclick: () => { finish(item, { [item.k]: false }); next(); } }, 'Still learning'),
    h('button', { class: 'btn know', onclick: () => { finish(item, { [item.k]: true }); next(); } }, 'Know'));
  const reveal = h('div', { class: 'row center' },
    h('button', {
      class: 'btn',
      onclick: e => {
        inner.classList.add('flipped');
        e.target.parentElement.hidden = true;
        grading.hidden = false;
        if (item.k === 'ru-it') speak(itSpoken(w));
      },
    }, 'Show answer'));
  root.append(flip, reveal, grading);
}

const answerInput = placeholder =>
  h('input', { autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', placeholder });

// Shared by the three typed-answer cards: a card plus a Check/Next button.
// check() runs on the first submit (grade, show feedback); the next submit moves on.
function formCard(root, next, cardKids, check, focusEl) {
  const btn = h('button', { class: 'btn', type: 'submit' }, 'Check');
  let checked = false;
  root.append(h('form', {
    onsubmit: e => {
      e.preventDefault();
      if (checked) return next();
      checked = true;
      check();
      btn.textContent = 'Next';
      btn.focus();
    },
  }, h('div', { class: 'card' }, cardKids), h('div', { class: 'row' }, btn)));
  focusEl.focus();
}

function showFeedback(fb, ok, correct) {
  fb.className = 'fb ' + (ok ? 'ok' : 'bad');
  fb.textContent = ok ? 'Correct!' : 'Answer: ' + correct;
}

function typeCard(root, item, next) {
  const w = item.w;
  const input = answerInput(item.k === 'ru-it' ? 'Italian' : 'Russian');
  const fb = h('div', { class: 'fb' });
  formCard(root, next, [
    h('div', { class: 'big' }, prompt(item), item.k === 'it-ru' ? speakBtn(itSpoken(w)) : null),
    input, fb,
  ], () => {
    const text = input.value;
    const ok = item.k === 'ru-it'
      ? itForms(w).some(x => normIt(x) === normIt(text))
      : ruList(w).concat(w.ru).some(x => normRu(x) === normRu(text));
    input.disabled = true;
    showFeedback(fb, ok, answer(item));
    if (item.k === 'ru-it') speak(itSpoken(w));
    finish(item, { [item.k]: ok });
  }, input);
}

function conjCard(root, item, next) {
  const w = item.w;
  const input = answerInput('Form');
  const fb = h('div', { class: 'fb' });
  formCard(root, next, [
    h('div', { class: 'big' }, w.it),
    h('div', { class: 'sub' }, w.ru),
    h('div', { class: 'pron' }, PRON_LABEL[item.p]),
    input, fb,
  ], () => {
    const expected = conjOf(w)[item.p];
    const ok = normIt(input.value) === normIt(expected);
    input.disabled = true;
    showFeedback(fb, ok, expected);
    speak(expected);
    finish(item, { [item.k]: ok });
  }, input);
}

function tableCard(root, item, next) {
  const w = item.w;
  const c = conjOf(w);
  const pronouns = PRON.filter(p => c[p]);
  const inputs = {};
  const marks = {};
  const fixes = {};
  const grid = h('div', { class: 'conj-grid' },
    pronouns.flatMap(p => {
      inputs[p] = answerInput(null);
      marks[p] = h('span', { class: 'mark' });
      fixes[p] = h('div', { class: 'fix', hidden: true });
      return [h('label', null, PRON_LABEL[p]), inputs[p], marks[p], fixes[p]];
    }));
  formCard(root, next, [
    h('div', { class: 'big' }, w.it),
    h('div', { class: 'sub' }, w.ru),
    grid,
  ], () => {
    const results = {};
    pronouns.forEach(p => {
      const ok = normIt(inputs[p].value) === normIt(c[p]);
      results['conj-' + p] = ok;
      inputs[p].disabled = true;
      marks[p].className = 'mark ' + (ok ? 'ok' : 'bad');
      marks[p].textContent = ok ? '✓' : '✗';
      if (!ok) { fixes[p].textContent = c[p]; fixes[p].hidden = false; }
    });
    finish(item, results);
  }, inputs[pronouns[0]]);
}

// ---------- CSV ----------
function parseCSV(text, delim) {
  text = text.replace(/^﻿/, '');
  const first = text.split(/\r?\n/, 1)[0];
  delim = delim || (first.split(';').length >= first.split(',').length ? ';' : ',');
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
      } else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delim) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      rows.push(row); row = [];
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  // A whole line typed into one Excel cell is saved quoted when it contains a comma
  // (";;la mattina;утром, по утрам;other;" in quotes), so it reads as one column. Split it again.
  return rows
    .map(r => (r.length === 1 && r[0].includes(delim) ? parseCSV(r[0], delim)[0] || r : r))
    .filter(r => r.some(c => c.trim() !== ''));
}

function importCSV(text) {
  const rows = parseCSV(text);
  if (!rows.length) return alert('The file is empty.');
  const header = rows[0].map(c => c.trim().toLowerCase());
  const col = Object.fromEntries(CSV_COLUMNS.map(n => [n, header.indexOf(n.toLowerCase())]));
  if (col.italian < 0 || col.russian < 0) return alert('The header row must contain "italian" and "russian" columns.');
  const get = (r, n) => (col[n] >= 0 ? (r[col[n]] || '').trim() : '');

  let added = 0, existing = 0, skipped = 0, autofilled = 0;
  const pastAdded = [];
  const irregular = [], notAdded = [];
  // An imported row is a word you already have when Italian and article match and at least one translation is shared
  // (la pesca — персик and la pesca — рыбалка stay separate words). Existing words are never changed.
  const itKey = w => [w.it, w.defArticle].map(s => (s || '').toLowerCase().replace(/\s+/g, ' ').trim()).join('|');
  const byIt = new Map();
  const remember = w => { const k = itKey(w); if (!byIt.has(k)) byIt.set(k, []); byIt.get(k).push(w); };
  words.forEach(remember);
  // Each imported word gets a date one millisecond after the previous one, so the date sort keeps the file's order.
  let stamp = Math.max(words.reduce((m, w) => Math.max(m, w.createdAt || 0), 0) + 1, Date.now());
  for (const r of rows.slice(1)) {
    const it = get(r, 'italian'), ru = get(r, 'russian');
    if (!it || !ru) { skipped++; continue; }
    const forms = {};
    PRON.forEach(p => { const v = get(r, p); if (v) forms[p] = v; });
    let pos = get(r, 'pos').toLowerCase();
    if (oldNoun(pos)) pos = 'noun'; // older files use noun-m / noun-f
    let part = get(r, 'participle'), aux = normAux(get(r, 'aux'));
    const partGiven = !!part; // typed in the file, not guessed
    if (!POS.includes(pos)) pos = Object.keys(forms).length || part ? 'verb' : 'other';
    // A verb row without forms gets the regular ones; irregular verbs stay empty and are listed at the end.
    let filled = false;
    if (pos === 'verb' && !Object.keys(forms).length) {
      const reg = regularForms(it);
      if (reg) { PRON.forEach((p, i) => { forms[p] = reg[i]; }); filled = true; }
    }
    // Passato prossimo: a missing participle or helper verb is suggested.
    if (pos === 'verb' && !part) { part = guessParticiple(it) || ''; if (part) filled = true; }
    if (pos === 'verb' && part && !aux) { aux = guessAux(it); filled = true; }
    const conj = {};
    if (Object.keys(forms).length) conj.presente = forms;
    if (pos === 'verb' && part) conj.passato = { aux, part };
    const data = {
      it, ru, pos,
      defArticle: get(r, 'defArticle').toLowerCase(),
      indefArticle: get(r, 'indefArticle').toLowerCase(),
      example: get(r, 'example'),
      conj: Object.keys(conj).length ? conj : undefined,
      updatedAt: Date.now(),
    };
    const newRu = ruList(data);
    const match = (byIt.get(itKey(data)) || []).find(w => {
      const have = new Set(ruList(w).map(normRu));
      return newRu.some(x => have.has(normRu(x)));
    });
    if (match) { // already in the library (or earlier in the file): leave it alone, but report translations it doesn't have
      // The one exception: a verb with no passato yet takes the one written in the file (guesses are never applied).
      if (match.pos === 'verb' && !passatoOf(match) && partGiven && conj.passato) {
        match.conj = Object.assign({}, match.conj, { passato: conj.passato });
        match.updatedAt = Date.now();
        if (!pastAdded.includes(match.it)) pastAdded.push(match.it);
      }
      existing++;
      const have = new Set(ruList(match).map(normRu));
      const extra = newRu.filter(x => !have.has(normRu(x)));
      const line = `${match.it} (${match.ru}): ${extra.join(', ')}`;
      if (extra.length && !notAdded.includes(line)) notAdded.push(line);
      continue;
    }
    const nw = { id: crypto.randomUUID(), srs: {}, createdAt: stamp++, ...data };
    words.push(nw);
    remember(nw);
    added++;
    if (filled) autofilled++;
    if (pos === 'verb' && !conj.presente && isIrregular(it)) irregular.push(it);
  }
  saveWords();
  alert(`Import finished: ${added} added, ${existing} already in your library, ${skipped} skipped (no Italian or Russian).`
    + (pastAdded.length ? `\n\nPassato prossimo added to ${pastAdded.length} verb${pastAdded.length === 1 ? '' : 's'} you already had: ${pastAdded.join(', ')}.` : '')
    + (autofilled ? `\n\n${autofilled} verb${autofilled === 1 ? '' : 's'} got forms filled in (present, past participle or helper verb). Please check them in the Library.` : '')
    + (irregular.length ? `\n\nIrregular verbs without present forms (type them by hand): ${irregular.join(', ')}.` : '')
    + (notAdded.length ? `\n\nNot added to existing words (add them by hand if you want):\n${notAdded.join('\n')}` : ''));
}

function exportCSV() {
  const esc = v => (/[;",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v);
  const lines = [CSV_COLUMNS.join(';')];
  for (const w of words) {
    const c = conjOf(w);
    const pp = passatoOf(w);
    const vals = [w.defArticle || '', w.indefArticle || '', w.it, w.ru, w.pos, w.example || '', ...PRON.map(p => c[p] || ''),
      pp ? pp.aux : '', pp ? pp.part : ''];
    lines.push(vals.map(esc).join(';'));
  }
  const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = h('a', { href: URL.createObjectURL(blob), download: 'italian-words.csv' });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ---------- settings ----------
// Every card a word can have: two directions, plus one per filled verb form.
function validKeys(w) {
  const forms = w.pos === 'verb' ? PRON.filter(p => conjOf(w)[p]).map(p => 'conj-' + p) : [];
  return ['ru-it', 'it-ru', ...forms];
}

function learningStats() {
  const s = { total: 0, new: 0, learning: 0, familiar: 0, mastered: 0 };
  for (const w of words) {
    for (const k of validKeys(w)) {
      s.total++;
      const e = srsGet(w, k);
      if (!e) s.new++;
      else if (e.box <= 2) s.learning++;
      else if (e.box <= 4) s.familiar++;
      else s.mastered++;
    }
  }
  return s;
}

function progressSection(s) {
  const today = dayStat(dayKey(new Date())) || { n: 0 };
  const tile = (value, label) => h('div', { class: 'tile' }, h('div', { class: 'num' }, String(value)), h('div', { class: 'muted' }, label));
  const parts = [['new', 'New', s.new], ['learning', 'Learning', s.learning], ['familiar', 'Familiar', s.familiar], ['mastered', 'Mastered', s.mastered]];
  return h('div', null,
    h('div', { class: 'stats' },
      tile(streak(), 'day streak'),
      tile(today.n, 'answered today')),
    s.total
      ? [
        h('div', { class: 'bar' }, parts.map(([cls, label, n]) => (n ? h('span', { class: 'seg ' + cls, style: `flex:${n}`, title: `${label}: ${n}` }) : null))),
        h('div', { class: 'legend' }, parts.map(([cls, label, n]) => h('span', null, h('i', { class: 'dot ' + cls }), `${label} ${n}`))),
      ]
      : h('p', { class: 'muted' }, 'Add some words to start tracking progress.'));
}

function renderSettings() {
  const root = $('#view-settings');
  root.replaceChildren();

  const fileInput = h('input', {
    type: 'file', accept: '.csv,text/csv,text/plain', hidden: true,
    onchange: async e => {
      const file = e.target.files[0];
      if (!file) return;
      importCSV(await file.text());
      e.target.value = '';
      renderSettings();
    },
  });

  root.append(
    h('h2', null, 'Settings'),
    h('p', { class: 'muted' }, `${words.length} word${words.length === 1 ? '' : 's'} in your library`),
    h('label', { class: 'row' },
      h('input', {
        type: 'checkbox', checked: settings.strict,
        onchange: e => { settings.strict = e.target.checked; saveSettings(); },
      }),
      h('span', null, 'Strict accents (è ≠ e) when typing Italian')),
    h('h3', null, 'Theme'),
    h('div', { class: 'row' }, ...['light', 'dark'].map(t =>
      h('button', {
        class: 'btn ' + (currentTheme() === t ? '' : 'secondary'),
        onclick: () => { settings.theme = t; saveSettings(); applyTheme(); renderSettings(); },
      }, t === 'light' ? 'Light' : 'Dark'))),
    h('h3', null, 'CSV'),
    h('p', { class: 'muted' }, 'Columns: ' + CSV_COLUMNS.join('; ') + '. Only italian and russian are required.'),
    h('div', { class: 'row' },
      h('button', { class: 'btn', onclick: () => fileInput.click() }, 'Import CSV'),
      h('button', { class: 'btn secondary', onclick: exportCSV }, 'Export CSV'),
      fileInput),
    h('h3', null, 'Progress'),
    progressSection(learningStats()),
    h('div', { class: 'row' },
      h('button', {
        class: 'btn',
        onclick: () => {
          const s = learningStats();
          if (s.total === s.new) return alert('There is no progress to reset yet.');
          const msg = `Reset progress on ${s.total - s.new} cards (${s.mastered} mastered, ${s.familiar} familiar, ${s.learning} learning)?\n\nYour words and streak are kept. This can't be undone.`;
          if (!confirm(msg)) return;
          words.forEach(w => { w.srs = {}; w.updatedAt = Date.now(); });
          saveWords();
          renderSettings();
        },
      }, 'Reset progress')),
    ...accountSection());
}

// ---------- account ----------
// Accounts are created in the Supabase dashboard; the app only signs in, changes the password and signs out.
const PAROLE_CFG = window.PAROLE_CONFIG || {};
const sb = window.supabase && PAROLE_CFG.url && PAROLE_CFG.anonKey && !PAROLE_CFG.url.startsWith('YOUR_')
  ? window.supabase.createClient(PAROLE_CFG.url, PAROLE_CFG.anonKey)
  : null;
let authSession = null;
const MIN_PASSWORD = 6;

function authMessage(err) {
  const m = (err && err.message) || '';
  if (/invalid login credentials/i.test(m)) return 'Wrong email or password.';
  if (/failed to fetch|network|load failed/i.test(m)) return "Can't reach the server. Check your internet connection.";
  if (/same password|different from the old/i.test(m)) return 'The new password must be different from the current one.';
  return m || 'Something went wrong. Please try again.';
}

function showLogin() {
  for (const name of Object.keys(views)) $('#view-' + name).hidden = true;
  $('nav').hidden = true;
  $('#view-login').hidden = false;
  renderLogin();
}

function renderLogin() {
  const root = $('#view-login');
  root.replaceChildren();
  const msg = h('p', { class: 'fb bad', role: 'alert' });
  const email = h('input', { type: 'email', autocomplete: 'username', required: true });
  const password = h('input', { type: 'password', autocomplete: 'current-password', required: true });
  const button = h('button', { class: 'btn', type: 'submit' }, 'Sign in');
  root.append(
    h('h2', null, 'Sign in'),
    h('p', { class: 'muted' }, 'Sign in to sync your words across devices.'),
    ...(sb ? [] : [h('p', { class: 'fb bad' }, 'The app is not connected to Supabase yet. Fill in config.js.')]),
    h('form', {
      class: 'login',
      onsubmit: async e => {
        e.preventDefault();
        if (!sb) return;
        msg.textContent = '';
        button.disabled = true;
        try {
          const { data, error } = await sb.auth.signInWithPassword({ email: email.value.trim(), password: password.value });
          if (error) throw error;
          authSession = data.session;
          show('library');
        } catch (err) {
          msg.textContent = authMessage(err);
          button.disabled = false;
        }
      },
    },
    h('label', { class: 'muted' }, 'Email'), email,
    h('label', { class: 'muted' }, 'Password'), password,
    msg,
    h('div', { class: 'row' }, button)));
}

function accountSection() {
  const email = authSession && authSession.user ? authSession.user.email : '';
  return [
    h('h3', null, 'Account'),
    h('p', { class: 'muted' }, 'Signed in as ' + email),
    h('p', { class: 'muted', id: 'sync-status' }, syncText()),
    h('div', { class: 'row' },
      h('button', { class: 'btn small', onclick: openChangePassword }, 'Change password'),
      h('button', { class: 'btn small secondary', onclick: () => sb.auth.signOut() }, 'Sign out')),
  ];
}

function openChangePassword() {
  const email = authSession && authSession.user ? authSession.user.email : '';
  const msg = h('p', { class: 'fb', role: 'status' });
  const setMsg = (text, ok) => { msg.className = 'fb ' + (ok ? 'ok' : 'bad'); msg.textContent = text; };
  const current = h('input', { type: 'password', autocomplete: 'current-password' });
  const next = h('input', { type: 'password', autocomplete: 'new-password' });
  const again = h('input', { type: 'password', autocomplete: 'new-password' });
  const save = h('button', { class: 'btn', type: 'submit' }, 'Change password');
  const cancel = h('button', { class: 'btn secondary', type: 'button', onclick: () => dlg.close() }, 'Cancel');

  const dlg = h('dialog');
  dlg.append(h('form', {
    method: 'dialog',
    onsubmit: async e => {
      e.preventDefault();
      if (!current.value) return setMsg('Enter your current password.');
      if (next.value.length < MIN_PASSWORD) return setMsg(`The new password must be at least ${MIN_PASSWORD} characters.`);
      if (next.value !== again.value) return setMsg("The new password and its confirmation don't match.");
      save.disabled = true;
      try {
        // Supabase doesn't check the current password on update, so verify it by signing in again first.
        const check = await sb.auth.signInWithPassword({ email, password: current.value });
        if (check.error) return setMsg(/invalid login credentials/i.test(check.error.message) ? 'The current password is wrong.' : authMessage(check.error));
        const { error } = await sb.auth.updateUser({ password: next.value });
        if (error) return setMsg(authMessage(error));
        current.value = next.value = again.value = '';
        setMsg('Password changed.', true);
        cancel.textContent = 'Close';
      } catch (err) {
        setMsg(authMessage(err));
      } finally {
        save.disabled = false;
      }
    },
  },
  h('button', { class: 'close-x', type: 'button', title: 'Cancel', 'aria-label': 'Cancel', onclick: () => dlg.close() }, '✕'),
  h('h2', null, 'Change password'),
  h('label', null, 'Current password'), current,
  h('label', null, 'New password'), next,
  h('label', null, 'Confirm new password'), again,
  msg,
  h('div', { class: 'row' }, cancel, save)));
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
  current.focus();
}

// ---------- sync ----------
// Offline-first: localStorage stays the source of truth. A sync pulls rows changed on the server and merges them
// per word (the newer updatedAt wins), then pushes what changed here. It runs on sign-in, app start, when the tab
// comes back, when the device goes online, and a moment after every edit or answer.
const SYNC_KEY = 'ivp.sync.v1';
let syncState = loadJSON(SYNC_KEY, {}); // { uid, deviceId, lastPull, logPushed }
const syncInfo = { at: 0, error: '' };
const PAGE = 1000;
const saveSyncState = () => localStorage.setItem(SYNC_KEY, JSON.stringify(syncState));
const persistWords = () => localStorage.setItem(WORDS_KEY, JSON.stringify(words)); // saveWords would re-trigger a sync
const persistTombs = () => localStorage.setItem(TOMB_KEY, JSON.stringify(tombs));

// A word's `sv` is the updatedAt the server last had for it, so a word is unsent when sv differs from updatedAt.
const rowToWord = r => ({
  id: r.id, it: r.it, ru: r.ru, pos: r.pos,
  defArticle: r.def_article, indefArticle: r.indef_article, example: r.example,
  conj: r.conj || undefined, srs: r.srs || {}, createdAt: r.created_at || undefined, updatedAt: r.updated_at, sv: r.updated_at,
});
const wordToRow = w => ({
  id: w.id, it: w.it, ru: w.ru, pos: w.pos,
  def_article: w.defArticle || '', indef_article: w.indefArticle || '', example: w.example || '',
  conj: w.conj || null, srs: w.srs || {}, created_at: w.createdAt || null, updated_at: w.updatedAt, deleted: false,
});

// Returns true when the local library changed.
function mergeRow(r) {
  const local = words.find(w => w.id === r.id);
  if (r.deleted) {
    if (!local) return false;
    if (local.updatedAt > r.updated_at) { local.sv = null; return false; } // edited here after the delete: send it back
    words = words.filter(w => w !== local);
    return true;
  }
  if (local) {
    if (local.updatedAt >= r.updated_at) {
      if (local.updatedAt === r.updated_at) local.sv = r.updated_at;
      return false;
    }
    words[words.indexOf(local)] = rowToWord(r);
    return true;
  }
  const t = tombs[r.id];
  if (t && t.t >= r.updated_at) return false; // deleted here after that version
  if (t) { delete tombs[r.id]; persistTombs(); }
  words.push(rowToWord(r));
  return true;
}

async function pullWords() {
  let changed = false;
  let latest = syncState.lastPull || '';
  for (let from = 0; ; from += PAGE) {
    let q = sb.from('words').select('*').order('synced_at').order('id').range(from, from + PAGE - 1);
    if (syncState.lastPull) q = q.gte('synced_at', syncState.lastPull);
    const { data, error } = await q;
    if (error) throw error;
    for (const r of data) {
      if (mergeRow(r)) changed = true;
      if (r.synced_at > latest) latest = r.synced_at;
    }
    if (data.length < PAGE) break;
  }
  syncState.lastPull = latest;
  if (changed) persistWords();
  return changed;
}

// The same word created separately on two devices has two ids. Words with the same Italian, article and Russian
// are merged: the most recently updated copy stays (ties go to the smaller id, so every device picks the same one)
// and takes the better box for each card; the others are deleted, and the delete syncs to every device.
function dedupeWords() {
  const groups = new Map();
  for (const w of words) {
    if (!w.it || !w.ru) continue;
    const k = wordKey(w);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(w);
  }
  let changed = false;
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    list.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0) || (a.id < b.id ? -1 : 1));
    const [keep, ...rest] = list;
    keep.srs = keep.srs || {};
    let merged = false;
    for (const w of rest) {
      for (const [card, e] of Object.entries(w.srs || {})) {
        if (!keep.srs[card] || e.box > keep.srs[card].box) { keep.srs[card] = e; merged = true; }
      }
      tombs[w.id] = { t: Date.now(), sent: false };
    }
    if (merged) keep.updatedAt = Date.now();
    const first = Math.min(...list.map(w => w.createdAt || Infinity));
    if (first !== Infinity && first !== keep.createdAt) { keep.createdAt = first; keep.sv = null; }
    words = words.filter(w => !rest.includes(w));
    changed = true;
  }
  if (changed) { persistWords(); persistTombs(); }
  return changed;
}

async function pushWords() {
  words.forEach(w => { if (!w.updatedAt) w.updatedAt = Date.now(); });
  const dirty = words.filter(w => w.sv !== w.updatedAt).map(w => [w, w.updatedAt]);
  const gone = Object.entries(tombs).filter(([, x]) => !x.sent);
  const rows = [
    ...dirty.map(([w]) => wordToRow(w)),
    // A batch upsert sends missing columns as null, so a delete row has to carry every not-null column.
    ...gone.map(([id, x]) => ({
      id, it: '', ru: '', pos: 'other', def_article: '', indef_article: '', example: '',
      conj: null, srs: {}, created_at: null, updated_at: x.t, deleted: true,
    })),
  ];
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await sb.from('words').upsert(rows.slice(i, i + 500), { onConflict: 'id' });
    if (error) throw error;
  }
  dirty.forEach(([w, at]) => { w.sv = at; });
  gone.forEach(([, x]) => { x.sent = true; });
  if (rows.length) { persistWords(); persistTombs(); }
}

// A deleted word stays on the server as an empty "deleted" row until every device has had time to hear about it,
// then it is removed for good. A device that stays offline longer than this keeps its copy of the word.
const TOMB_KEEP_DAYS = 3;
async function purgeTombstones() {
  if (Date.now() - (syncState.lastPurge || 0) < 36e5) return; // at most once an hour
  const cutoff = Date.now() - TOMB_KEEP_DAYS * DAY;
  const { error } = await sb.from('words').delete().eq('deleted', true).lt('updated_at', cutoff);
  if (error) throw error;
  syncState.lastPurge = Date.now();
  const old = Object.entries(tombs).filter(([, x]) => x.sent && x.t < cutoff);
  if (old.length) { old.forEach(([id]) => { delete tombs[id]; }); persistTombs(); }
}

// Each device pushes its own per-day counts; the other devices' counts are summed into logOthers.
async function syncLog() {
  const pushed = syncState.logPushed || (syncState.logPushed = {});
  const rows = Object.entries(log)
    .filter(([day, v]) => pushed[day] !== v.n + '/' + v.ok)
    .map(([day, v]) => ({ device_id: syncState.deviceId, day, n: v.n, ok: v.ok }));
  if (rows.length) {
    const { error } = await sb.from('daily_log').upsert(rows, { onConflict: 'user_id,device_id,day' });
    if (error) throw error;
    rows.forEach(r => { pushed[r.day] = r.n + '/' + r.ok; });
  }
  const cutoff = dayKey(new Date(Date.now() - 400 * DAY));
  const { data, error } = await sb.from('daily_log').select('day,n,ok').neq('device_id', syncState.deviceId).gte('day', cutoff);
  if (error) throw error;
  const sum = {};
  for (const r of data) {
    const s = sum[r.day] || (sum[r.day] = { n: 0, ok: 0 });
    s.n += r.n;
    s.ok += r.ok;
  }
  if (JSON.stringify(sum) === JSON.stringify(logOthers)) return false;
  logOthers = sum;
  localStorage.setItem(LOG_OTHERS_KEY, JSON.stringify(logOthers));
  return true;
}

// A different account signed in on this device: don't mix its words into the previous account.
function resetLocalData() {
  words = []; tombs = {}; log = {}; logOthers = {}; syncState = {};
  [WORDS_KEY, TOMB_KEY, LOG_KEY, LOG_OTHERS_KEY, SYNC_KEY].forEach(k => localStorage.removeItem(k));
}

const syncText = () => (syncInfo.error ? 'Sync problem: ' + syncInfo.error
  : syncInfo.at ? 'Synced at ' + new Date(syncInfo.at).toLocaleString([], { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
  : 'Not synced yet');
const updateSyncStatus = () => { const el = $('#sync-status'); if (el) el.textContent = syncText(); };

function refreshAfterSync() {
  if (document.querySelector('dialog[open]')) return;
  if (currentView === 'train' && session) return; // don't reshuffle a practice in progress
  views[currentView]();
}

let syncing = false, syncAgain = false, syncTimer = null;
async function syncNow() {
  if (!sb || !authSession) return;
  if (syncing) { syncAgain = true; return; }
  syncing = true;
  try {
    const uid = authSession.user.id;
    if (syncState.uid && syncState.uid !== uid) resetLocalData();
    syncState.uid = uid;
    if (!syncState.deviceId) syncState.deviceId = crypto.randomUUID();
    const a = await pullWords();
    if (backfillCreated()) persistWords();
    const d = dedupeWords();
    await pushWords();
    await purgeTombstones();
    const b = await syncLog();
    syncInfo.at = Date.now();
    syncInfo.error = '';
    if (a || b || d) refreshAfterSync();
  } catch (err) {
    syncInfo.error = navigator.onLine ? ((err && err.message) || 'unknown error') : 'offline, will retry';
  } finally {
    saveSyncState();
    syncing = false;
    updateSyncStatus();
    if (syncAgain) { syncAgain = false; scheduleSync(); }
  }
}
function scheduleSync(delay = 2000) {
  if (!sb || !authSession) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(syncNow, delay);
}
hooks.changed = () => scheduleSync();
document.addEventListener('visibilitychange', () => { if (!document.hidden) scheduleSync(300); });
window.addEventListener('online', () => scheduleSync(300));

// ---------- boot ----------
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
async function boot() {
  if (sb) {
    sb.auth.onAuthStateChange((event, s) => {
      authSession = s;
      if (event === 'SIGNED_OUT') { clearTimeout(syncTimer); showLogin(); }
      else if (event === 'SIGNED_IN') scheduleSync(300);
    });
    try { authSession = (await sb.auth.getSession()).data.session; } catch (e) { authSession = null; }
  }
  show('library');
  scheduleSync(0);
}
boot();
