'use strict';
// Reader and link editor. All content comes from data files; see docs in README.md.
const ROOT = new URLSearchParams(location.search).has('demo') ? 'demo' : 'data';
const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids);
  return n;
};
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(ROOT + ':' + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(ROOT + ':' + k, JSON.stringify(v)); } catch {} },
  del(k) { try { localStorage.removeItem(ROOT + ':' + k); } catch {} }
};

let manifest, versions, prefs, section;
let units = [];        // meaning units of the open section
let docs = {};         // versionId -> {segments, absent}
let colorAll = false, editing = false, active = [], pinnedByTap = false, sel = null;

async function load(path) {
  const r = await fetch(`${ROOT}/${path}`, { cache: 'no-cache' });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`${path}: ${r.status}`);
  try { return await r.json(); } catch (e) { throw new Error(`${path} is not valid JSON (${e.message})`); }
}
const draftKey = v => `draft:${section}:${v}`;

async function openSection(n) {
  section = n;
  const id = String(n).padStart(2, '0');
  units = (await load(`units/${id}.json`))?.units ?? [];
  docs = {};
  await Promise.all(versions.map(async v => {
    const file = await load(`text/${id}/${v.id}.json`);
    let draft = store.get(draftKey(v.id), null);
    // Once an edited file has been uploaded, the browser copy is no longer needed.
    if (draft && file && serialise(draft) === serialise(file)) { store.del(draftKey(v.id)); draft = null; }
    if (file) docs[v.id] = draft ? { ...draft, changed: true } : file;
  }));
  $('section').value = n;
  $('prev').disabled = n <= 1;
  $('next').disabled = n >= manifest.sections;
  history.replaceState(null, '', `${location.pathname}${location.search}#${n}`);
  clearActive(); sel = null; $('editor').hidden = true;
  render();
}

function ordered() {
  const known = versions.map(v => v.id);
  const order = prefs.order.filter(i => known.includes(i));
  known.forEach(i => order.includes(i) || order.push(i));
  return order.map(i => versions.find(v => v.id === i));
}
const visible = () => ordered().filter(v => !prefs.hidden.includes(v.id));

// Golden-angle hues keep neighbouring units distinct.
const color = unit => `hsl(${(Math.max(0, units.findIndex(u => u.id === unit)) * 137.5) % 360} 70% var(--l))`;

function render() {
  const main = $('columns');
  main.replaceChildren();
  const shown = visible();
  const any = Object.keys(docs).length;
  $('notice').hidden = !!any;
  $('notice').textContent = any ? '' : `No texts have been added for section ${section} yet.` +
    (ROOT === 'data' ? ' Add ?demo to the web address to try the reader with made-up sample text.' : '');
  if (!any) { $('sources').replaceChildren(); return; }
  for (const v of shown) {
    const doc = docs[v.id];
    const head = el('h2', {}, el('span', { textContent: v.label }), el('span', { className: 'badge' }));
    const body = el('div', { className: 'text', lang: v.lang, dir: v.dir || 'ltr' });
    if (!doc) body.textContent = 'Not yet added for this section.';
    else doc.segments.forEach((s, i) => {
      const span = el('span', { className: 'seg', textContent: s.text });
      span.dataset.v = v.id; span.dataset.i = i;
      if (s.units?.length) {
        span.dataset.units = s.units.join(' ');
        span.tabIndex = 0;
        if (s.status !== 'checked') span.classList.add('draft');
        if (colorAll) span.style.background = color(s.units[0]);
      }
      if (s.unsure) span.classList.add('unsure');
      if (s.extra) span.classList.add('extra');
      const tip = [s.extra && 'Extra text: no equivalent elsewhere', s.unsure && 'Unsure link', s.note].filter(Boolean);
      if (tip.length) span.title = tip.join(' — ');
      if (sel && sel.v === v.id && sel.i === i) span.classList.add('sel');
      body.append(span);
    });
    main.append(el('article', { id: 'v-' + v.id }, head, body));
  }
  $('sources').replaceChildren(...shown.map(v => el('p', {},
    el('strong', { textContent: v.label + ': ' }),
    [v.translator, v.date, v.source, v.terms].filter(Boolean).join(' · ') + ' ',
    v.url ? el('a', { href: v.url, textContent: 'source', rel: 'noopener' }) : '')));
  paint();
}

function paint() {
  for (const span of document.querySelectorAll('.seg'))
    span.classList.toggle('hit', (span.dataset.units || '').split(' ').some(u => active.includes(u)));
  const lines = [];
  for (const v of visible()) {
    const doc = docs[v.id];
    const badge = document.querySelector(`#v-${CSS.escape(v.id)} .badge`);
    if (!badge) continue;
    badge.textContent = doc?.changed ? 'unsaved edits' : '';
    if (!active.length || !doc) continue;
    const found = doc.segments.filter(s => s.units?.some(u => active.includes(u))).map(s => s.text.trim());
    // "absent" is a confirmed gap; anything else unlinked is only not linked yet.
    const gap = active.every(u => doc.absent?.includes(u)) ? 'not in this version' : 'no link yet';
    if (!found.length) badge.textContent = gap;
    lines.push(el('p', { lang: v.lang }, el('b', { textContent: v.label }), found.join(' … ') || `— ${gap}`));
  }
  $('pinned').replaceChildren(...lines);
  $('pinned').hidden = !(pinnedByTap && active.length && !editing);
}
function clearActive() { active = []; pinnedByTap = false; paint(); }

/* ---------- editor ---------- */
function change(fn) {
  const doc = docs[sel.v];
  fn(doc.segments[sel.i], doc);
  doc.changed = true;
  store.set(draftKey(sel.v), { ...doc, changed: undefined });
  render(); showEditor();
}

// One segment per line keeps files easy to read and compare on GitHub.
function serialise(doc) {
  const rows = doc.segments.map(s => '    ' + JSON.stringify(s)).join(',\n');
  const absent = doc.absent?.length ? `  "absent": ${JSON.stringify(doc.absent)},\n` : '';
  return `{\n${absent}  "segments": [\n${rows}\n  ]\n}\n`;
}

function showEditor() {
  const panel = $('editor');
  const doc = docs[sel?.v];
  if (!editing || !doc) { panel.hidden = true; return; }
  const s = doc.segments[sel.i];
  const v = versions.find(x => x.id === sel.v);
  const btn = (text, on, pressed) => {
    const b = el('button', { textContent: text, onclick: on });
    if (pressed !== undefined) b.setAttribute('aria-pressed', pressed);
    return b;
  };
  const linkChips = units.map(u => btn(`${u.id} ${u.label || ''}`, () => change(seg => {
    const set = new Set(seg.units || []);
    set.has(u.id) ? set.delete(u.id) : set.add(u.id);
    seg.units = [...set];
    seg.status = 'draft';
    if (set.size) delete seg.extra;
  }), !!s.units?.includes(u.id)));
  const absentChips = units.map(u => btn(u.id, () => change((_, d) => {
    const set = new Set(d.absent || []);
    set.has(u.id) ? set.delete(u.id) : set.add(u.id);
    d.absent = [...set];
  }), !!doc.absent?.includes(u.id)));
  const piece = el('input', { value: '', placeholder: 'Type where the 2nd part starts' });

  panel.replaceChildren(
    el('strong', { textContent: `${v.label}: “${s.text.trim()}”` }),
    el('div', { textContent: 'Linked to:' }), el('div', { className: 'chips' }, ...linkChips),
    el('div', { className: 'chips' },
      btn('Checked', () => change(x => { x.status = x.status === 'checked' ? 'draft' : 'checked'; }), s.status === 'checked'),
      btn('Unsure', () => change(x => { x.unsure = !x.unsure || undefined; }), !!s.unsure),
      btn('Extra text', () => change(x => {
        x.extra = !x.extra || undefined;
        if (x.extra) x.units = [];
      }), !!s.extra)),
    el('div', { className: 'chips' }, piece,
      btn('Split', () => {
        const at = s.text.indexOf(piece.value);
        if (!piece.value || at <= 0) return alert('Type characters that appear after the start of this phrase.');
        change((x, d) => {
          d.segments.splice(sel.i + 1, 0, { ...x, text: x.text.slice(at), status: 'draft' });
          x.text = x.text.slice(0, at); x.status = 'draft';
        });
      }),
      btn('Join with next', () => change((x, d) => {
        const n = d.segments[sel.i + 1];
        if (!n) return;
        x.text += n.text;
        x.units = [...new Set([...(x.units || []), ...(n.units || [])])];
        x.status = 'draft';
        if (x.units.length) delete x.extra;
        d.segments.splice(sel.i + 1, 1);
      }))),
    el('details', {}, el('summary', { textContent: 'Units this version does not contain' }),
      el('div', { className: 'chips' }, ...absentChips)),
    el('div', { className: 'chips' },
      btn('Download corrected file', () => {
        const a = el('a', { href: URL.createObjectURL(new Blob([serialise(doc)], { type: 'application/json' })), download: `${sel.v}.json` });
        a.click();
      }),
      btn('Discard my edits', () => {
        if (!confirm('Discard unsaved edits to this version in this section?')) return;
        store.del(draftKey(sel.v)); openSection(section);
      }),
      btn('Close', () => { sel = null; panel.hidden = true; render(); })),
    el('small', { textContent: `Upload the download to ${ROOT}/text/${String(section).padStart(2, '0')}/ on GitHub to make the change public.` }));
  panel.hidden = false;
}

/* ---------- events ---------- */
const segOf = e => e.target.closest?.('.seg');
const unitsOf = s => (s?.dataset.units || '').split(' ').filter(Boolean);

$('columns').addEventListener('pointerover', e => {
  if (e.pointerType !== 'mouse' || editing || pinnedByTap) return;
  active = unitsOf(segOf(e)); paint();
});
$('columns').addEventListener('pointerleave', e => {
  if (e.pointerType === 'mouse' && !pinnedByTap) clearActive();
});
function choose(s) {
  if (editing) {
    if (!s) return;
    sel = { v: s.dataset.v, i: +s.dataset.i };
    render(); showEditor(); return;
  }
  const u = unitsOf(s);
  if (!u.length || (pinnedByTap && u.join() === active.join())) return clearActive();
  active = u; pinnedByTap = true; paint();
}
$('columns').addEventListener('click', e => choose(segOf(e)));
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') clearActive();
  if ((e.key === 'Enter' || e.key === ' ') && segOf(e)) { e.preventDefault(); choose(segOf(e)); }
});

function versionsPanel() {
  const list = ordered();
  const move = (i, by) => {
    const ids = list.map(v => v.id);
    [ids[i], ids[i + by]] = [ids[i + by], ids[i]];
    prefs.order = ids; save();
  };
  $('versionsPanel').replaceChildren(...list.map((v, i) => {
    const box = el('input', { type: 'checkbox', checked: !prefs.hidden.includes(v.id), onchange: () => {
      prefs.hidden = box.checked ? prefs.hidden.filter(x => x !== v.id) : [...prefs.hidden, v.id];
      save();
    } });
    return el('div', { className: 'vrow' },
      el('label', {}, box, ' ' + v.label),
      el('button', { textContent: '↑', ariaLabel: `Move ${v.label} earlier`, disabled: i === 0, onclick: () => move(i, -1) }),
      el('button', { textContent: '↓', ariaLabel: `Move ${v.label} later`, disabled: i === list.length - 1, onclick: () => move(i, 1) }));
  }));
}
function save() { store.set('prefs', prefs); versionsPanel(); render(); }

$('versionsBtn').onclick = () => {
  const p = $('versionsPanel');
  p.hidden = !p.hidden;
  $('versionsBtn').setAttribute('aria-expanded', !p.hidden);
};
$('colorBtn').onclick = () => { colorAll = !colorAll; $('colorBtn').setAttribute('aria-pressed', colorAll); render(); };
$('editBtn').onclick = () => {
  editing = !editing; sel = null;
  $('editBtn').setAttribute('aria-pressed', editing);
  document.body.classList.toggle('editing', editing);
  $('editor').hidden = true; clearActive(); render();
};
$('section').onchange = e => openSection(+e.target.value).catch(fail);
$('prev').onclick = () => openSection(section - 1).catch(fail);
$('next').onclick = () => openSection(section + 1).catch(fail);

function fail(e) {
  $('notice').hidden = false;
  $('notice').textContent = 'Could not load the data: ' + e.message;
}

(async () => {
  manifest = await load('manifest.json');
  versions = manifest.versions;
  prefs = store.get('prefs', { order: [], hidden: [] });
  for (let n = 1; n <= manifest.sections; n++)
    $('section').append(el('option', { value: n, textContent: `Section ${n}` }));
  versionsPanel();
  const n = parseInt(location.hash.slice(1), 10);
  await openSection(n >= 1 && n <= manifest.sections ? n : 1);
})().catch(fail);
