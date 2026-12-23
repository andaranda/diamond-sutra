'use strict';
// Reader and link editor. All content comes from data files; see docs in README.md.
const ROOT = 'data';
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
  $('notice').textContent = any ? '' : `No texts have been added for section ${section} yet.`;
  if (!any) return;
  for (const v of shown) {
    const doc = docs[v.id];
    const head = el('h2', {}, grip(v), el('span', { className: 'badge' }));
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

function versionChips() {
  $('chips').replaceChildren(...ordered().map(v => {
    const on = !prefs.hidden.includes(v.id);
    const chip = el('button', { textContent: v.label, onclick: () => {
      prefs.hidden = on ? [...prefs.hidden, v.id] : prefs.hidden.filter(x => x !== v.id);
      save();
    } });
    chip.setAttribute('aria-pressed', on);
    return chip;
  }));
}
function save() {
  const x = $('chips').scrollLeft;
  store.set('prefs', prefs); versionChips(); render();
  $('chips').scrollLeft = x;
}

/* ---------- reordering ---------- */
// Visible cards take the new order; hidden versions keep their places.
function keepOrder(shownIds) {
  const next = [...shownIds];
  prefs.order = ordered().map(v => prefs.hidden.includes(v.id) ? v.id : next.shift());
  store.set('prefs', prefs); versionChips();
}
const cardIds = () => [...$('columns').children].map(a => a.id.slice(2));

function grip(v) {
  const g = el('button', { className: 'grip', textContent: '⠿ ' + v.label,
    title: 'Drag to move (or use the arrow keys)' });
  g.addEventListener('pointerdown', e => startDrag(e, g.closest('article')));
  g.addEventListener('keydown', e => {
    const by = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
    if (!by) return;
    e.preventDefault();
    const ids = cardIds(), i = ids.indexOf(v.id), j = i + by;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    keepOrder(ids); render();
    document.querySelector(`#v-${CSS.escape(v.id)} .grip`).focus();
  });
  return g;
}

function startDrag(e, card) {
  if (e.button) return;
  e.preventDefault();
  const main = $('columns');
  let x = e.clientX, y = e.clientY, last = null, frame;
  card.classList.add('dragging');
  const step = () => {
    // Scroll when the finger is near an edge, so tall phone cards can travel.
    if (y > innerHeight - 70) scrollBy(0, 12);
    else if (y < 150) scrollBy(0, -12);
    const over = document.elementFromPoint(x, y)?.closest('#columns > article');
    if (over && over !== card && over !== last) {
      const cards = [...main.children];
      const forward = cards.indexOf(over) > cards.indexOf(card);
      // Move the other cards, never the one held: detaching it would drop the touch.
      if (forward) {
        for (const c of cards.slice(cards.indexOf(card) + 1, cards.indexOf(over) + 1)) main.insertBefore(c, card);
      } else {
        const after = card.nextSibling;
        for (const c of cards.slice(cards.indexOf(over), cards.indexOf(card))) main.insertBefore(c, after);
      }
    }
    last = over === card ? null : over;
    frame = requestAnimationFrame(step);
  };
  const move = ev => { x = ev.clientX; y = ev.clientY; };
  const end = () => {
    cancelAnimationFrame(frame);
    removeEventListener('pointermove', move);
    removeEventListener('pointerup', end);
    removeEventListener('pointercancel', end);
    card.classList.remove('dragging');
    keepOrder(cardIds()); paint();
  };
  addEventListener('pointermove', move);
  addEventListener('pointerup', end);
  addEventListener('pointercancel', end);
  frame = requestAnimationFrame(step);
}

/* ---------- type size ---------- */
function zoom(by) {
  prefs.zoom = Math.min(2, Math.max(0.7, Math.round(((prefs.zoom || 1) + by) * 10) / 10));
  document.documentElement.style.setProperty('--zoom', prefs.zoom);
  $('smaller').disabled = prefs.zoom <= 0.7;
  $('larger').disabled = prefs.zoom >= 2;
  store.set('prefs', prefs);
}
$('smaller').onclick = () => zoom(-0.1);
$('larger').onclick = () => zoom(0.1);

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
  versionChips();
  zoom(0);
  const n = parseInt(location.hash.slice(1), 10);
  await openSection(n >= 1 && n <= manifest.sections ? n : manifest.start || 1);
})().catch(fail);
