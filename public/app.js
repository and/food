'use strict';
// No framework, no innerHTML: every piece of user- or Wikipedia-derived text goes in through textContent.
const view = document.getElementById('view');
const dialog = document.getElementById('dish-dialog');
const app = { me: null, meta: null, places: [], knownPlaces: [] };
const SPICE = ['', 'Mild', 'Medium-mild', 'Medium', 'Hot', 'Fire-eater'];

function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === false || v == null) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else if (k in el && k !== 'list') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  return el;
}

async function api(method, url, body) {
  const res = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `request failed (${res.status})`);
  return data;
}
const qs = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== '' && v != null && v !== false)).toString();
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const showError = (host, e) => host.replaceChildren(h('div', { class: 'note error' }, e.message));

// ---------------- places ----------------
function placeOptions() {
  const labels = new Set();
  app.places.forEach((p) => { labels.add(p.label); if (p.state) labels.add(`${p.state}, ${p.country}`); });
  return h('datalist', { id: 'places-list' }, [...labels].sort().map((l) => h('option', { value: l })));
}
function parsePlace(text) {
  const parts = text.split(',').map((s) => s.trim()).filter(Boolean);
  if (parts.length === 3) return { city: parts[0], state: parts[1], country: parts[2] };
  if (parts.length === 2) return { city: '', state: parts[0], country: parts[1] };
  if (parts.length === 1) return { city: '', state: '', country: parts[0] };
  return null;
}
const placeText = (p) => [p.city, p.state, p.country].filter(Boolean).join(', ');

// ---------------- shared bits ----------------
function badges(d) {
  return [
    h('span', { class: 'badge' }, d.category),
    d.diet === 'veg' ? h('span', { class: 'badge veg' }, 'veg') : null,
    d.diet === 'non-veg' ? h('span', { class: 'badge nonveg' }, 'non-veg') : null,
    d.alcoholic ? h('span', { class: 'badge' }, 'alcoholic') : null,
  ];
}

function renderResults(host, data, { empty } = {}) {
  host.replaceChildren();
  if (data.scopeKnown === false) host.append(h('div', { class: 'note' }, `Nobody has listed "${data.scope}" as a place they have lived yet.`));
  if (data.matchedOn && data.matchedOn !== 'text') {
    const label = { city: 'your home town', state: 'your home state', country: 'your home country' }[data.matchedOn];
    host.append(h('div', { class: 'note' }, `Suggestions come from people from ${data.from} (matched on ${label}${data.matchedOn !== 'city' ? ', since nobody from closer to home has voted here yet' : ''}).`));
  }
  if (!data.results.length) { host.append(h('div', { class: 'empty' }, empty || 'No votes match yet. Be the first to vote!')); return; }
  const max = Math.max(...data.results.map((r) => r.voters));
  host.append(h('ol', { class: 'results' }, data.results.map((r, i) => {
    const bar = h('span', { class: 'bar' });
    bar.style.width = `${Math.round((r.voters / max) * 100)}%`;
    return h('li', { class: 'row' },
      h('span', { class: 'rank' }, i + 1),
      h('div', {}, h('button', { class: 'name', onclick: () => openDish(r.id) }, r.name), h('div', { class: 'meta' }, badges(r))),
      h('div', { class: 'count' }, r.voters, h('small', {}, r.voters === 1 ? 'person' : 'people')),
      bar);
  })));
}

// ---------------- explore ----------------
const PRESETS = [
  { label: 'Most loved in India', q: { scope: 'India' } },
  { label: 'Most loved in Bangalore', q: { scope: 'Bangalore' } },
  { label: 'Bangalore · loved by people from Kerala', q: { scope: 'Bangalore', origin: 'Kerala' } },
  { label: 'Bangalore · for a sweet tooth', q: { scope: 'Bangalore', taste: 'sweet' } },
  { label: 'Bangalore · worth trying for me', q: { scope: 'Bangalore', mode: 'try' } },
];

function exploreView() {
  const out = h('div', {});
  const f = {
    scope: h('input', { type: 'text', list: 'scope-list', placeholder: 'India, Karnataka, Bangalore…', autocomplete: 'off' }),
    origin: h('input', { type: 'text', list: 'scope-list', placeholder: 'Anywhere', autocomplete: 'off' }),
    taste: h('select', {}, h('option', { value: '' }, 'Any taste'), app.meta.tastes.map((t) => h('option', { value: t }, `${cap(t)} lovers`))),
    category: h('select', {}, h('option', { value: '' }, 'All kinds of food'), app.meta.categories.map((c) => h('option', { value: c.category }, cap(c.category)))),
    spiceMin: h('select', {}, h('option', { value: '' }, 'Any'), [1, 2, 3, 4, 5].map((n) => h('option', { value: n }, `${n}+ ${SPICE[n]}`))),
    spiceMax: h('select', {}, h('option', { value: '' }, 'Any'), [1, 2, 3, 4, 5].map((n) => h('option', { value: n }, `up to ${n} ${SPICE[n]}`))),
    mode: h('select', {}, h('option', { value: 'top' }, 'Most loved'), h('option', { value: 'try' }, 'Worth trying for people from…')),
  };
  const scopes = new Set();
  app.places.forEach((p) => [p.city, p.state, p.country].filter(Boolean).forEach((x) => scopes.add(x)));
  const results = h('div', {});
  let chips;
  async function run() {
    results.replaceChildren(h('div', { class: 'empty' }, 'Loading…'));
    const q = { scope: f.scope.value.trim(), origin: f.origin.value.trim(), taste: f.taste.value, category: f.category.value, spiceMin: f.spiceMin.value, spiceMax: f.spiceMax.value, limit: 25 };
    try {
      if (f.mode.value === 'try') {
        if (!q.scope) throw new Error('Tell us which place you want suggestions for.');
        const r = await api('GET', '/api/insights/recommend?' + qs({ scope: q.scope, from: q.origin, taste: q.taste, category: q.category, spiceMin: q.spiceMin, spiceMax: q.spiceMax, limit: q.limit }));
        renderResults(results, r, { empty: 'Nothing new to suggest: either nobody from there has voted in this place, or you have already voted for everything they like.' });
      } else {
        renderResults(results, await api('GET', '/api/insights/top?' + qs(q)), { empty: 'No votes match these filters yet.' });
      }
    } catch (e) { showError(results, e); }
  }
  function apply(preset, i) {
    Object.keys(f).forEach((k) => (f[k].value = ''));
    f.mode.value = preset.q.mode || 'top';
    Object.entries(preset.q).forEach(([k, v]) => k !== 'mode' && (f[k].value = v));
    chips.forEach((c, j) => c.classList.toggle('on', i === j));
    run();
  }
  chips = PRESETS.map((p, i) => h('button', { class: 'chip', onclick: () => apply(p, i) }, p.label));
  const field = (label, el) => h('div', {}, h('label', {}, label), el);
  out.append(
    h('h1', {}, 'What does the subcontinent love to eat?'),
    h('p', { class: 'lede' }, `${app.meta.stats.dishes} dishes from Wikipedia. Everyone tells us where they are from and where they have lived, then votes for the foods they love. Ask anything: what is loved in a city, by whom, and what you should try next.`),
    h('div', { class: 'chips' }, chips),
    h('datalist', { id: 'scope-list' }, [...scopes].sort().map((s) => h('option', { value: s }))),
    h('form', { class: 'card stack', onsubmit: (e) => { e.preventDefault(); chips.forEach((c) => c.classList.remove('on')); run(); } },
      h('div', { class: 'grid' }, field('Show', f.mode), field('Where is it eaten?', f.scope), field('Loved by people from', f.origin), field('Taste', f.taste)),
      h('div', { class: 'grid' }, field('Kind of food', f.category), field('Spice tolerance of voters (from)', f.spiceMin), field('(to)', f.spiceMax),
        h('div', {}, h('label', {}, ' '), h('button', { class: 'primary', type: 'submit' }, 'Show me')))),
    results);
  if (app.me && !f.scope.value) f.scope.value = '';
  apply(PRESETS[0], 0);
  return out;
}

// ---------------- all dishes ----------------
function dishesView() {
  const st = { q: '', category: '', country: '', veg: false, noAlcohol: false, offset: 0 };
  const list = h('div', {}); const pager = h('div', { class: 'pager' });
  const search = h('input', { type: 'search', placeholder: 'Search dishes (e.g. jalebi, thukpa)…', onchange: (e) => { st.q = e.target.value.trim(); st.offset = 0; load(); } });
  const cat = h('select', { onchange: (e) => { st.category = e.target.value; st.offset = 0; load(); } }, h('option', { value: '' }, 'All kinds'), app.meta.categories.map((c) => h('option', { value: c.category }, `${cap(c.category)} (${c.n})`)));
  const cty = h('select', { onchange: (e) => { st.country = e.target.value; st.offset = 0; load(); } }, h('option', { value: '' }, 'All countries'), app.meta.countries.map((c) => h('option', { value: c }, c)));
  const veg = h('input', { type: 'checkbox', onchange: (e) => { st.veg = e.target.checked; st.offset = 0; load(); } });
  async function load() {
    list.replaceChildren(h('div', { class: 'empty' }, 'Loading…'));
    try {
      const r = await api('GET', '/api/dishes?' + qs({ q: st.q, category: st.category, country: st.country, diet: st.veg ? 'veg' : '', limit: 40, offset: st.offset }));
      list.replaceChildren(h('ul', { class: 'results' }, r.results.map((d) => h('li', { class: 'row' },
        h('span', { class: 'rank' }, d.my_votes ? '♥' : ''),
        h('div', {}, h('button', { class: 'name', onclick: () => openDish(d.id) }, d.name),
          h('div', { class: 'meta' }, badges(d), d.countries.join(' · '), d.regions.length ? ` — ${d.regions.slice(0, 3).join(', ')}` : '')),
        h('div', { class: 'count' }, d.voters, h('small', {}, d.voters === 1 ? 'vote' : 'votes'))))));
      if (!r.results.length) list.replaceChildren(h('div', { class: 'empty' }, 'No dish matches.'));
      pager.replaceChildren(
        h('button', { disabled: st.offset === 0, onclick: () => { st.offset = Math.max(0, st.offset - 40); load(); } }, '← Previous'),
        h('span', {}, `${r.total ? st.offset + 1 : 0}–${Math.min(st.offset + 40, r.total)} of ${r.total}`),
        h('button', { disabled: st.offset + 40 >= r.total, onclick: () => { st.offset += 40; load(); } }, 'Next →'));
    } catch (e) { showError(list, e); }
  }
  load();
  return h('div', {},
    h('h1', {}, 'All dishes'),
    h('p', { class: 'lede' }, 'Mains, sides, snacks, breads, sweets and drinks. Open a dish to see the Wikipedia pages it comes from, and to vote for it.'),
    h('div', { class: 'card toolbar' },
      h('div', {}, h('label', {}, 'Search'), search), h('div', {}, h('label', {}, 'Kind'), cat), h('div', {}, h('label', {}, 'Country'), cty),
      h('div', {}, h('label', {}, 'Diet'), h('label', { class: 'checks' }, veg, 'No meat/fish'))),
    list, pager);
}

// ---------------- dish dialog ----------------
async function openDish(id) {
  dialog.replaceChildren(h('p', {}, 'Loading…'));
  dialog.showModal();
  try {
    const d = await api('GET', `/api/dishes/${id}`);
    const votes = new Set(d.myPlaceIds);
    const voteBox = h('div', {});
    const drawVotes = () => {
      voteBox.replaceChildren();
      if (!app.me) { voteBox.append(h('p', {}, h('a', { href: '#/me', onclick: () => dialog.close() }, 'Join or log in'), ' to vote for this dish.')); return; }
      voteBox.append(h('p', { class: 'muted small' }, 'Where have you eaten this and loved it? Pick any place you have lived.'));
      app.me.stayed.forEach((p) => {
        const on = votes.has(p.id);
        const btn = h('button', { class: on ? 'voted' : '', 'aria-pressed': String(on) }, on ? '♥ Loved' : '♡ I love this here');
        btn.addEventListener('click', async () => {
          btn.disabled = true;
          try { await api(on ? 'DELETE' : 'POST', '/api/votes', { dishId: d.id, placeId: p.id }); on ? votes.delete(p.id) : votes.add(p.id); }
          catch (e) { voteBox.prepend(h('div', { class: 'note error' }, e.message)); }
          drawVotes();
        });
        voteBox.append(h('div', { class: 'vote-row' }, h('span', {}, p.label), btn));
      });
    };
    drawVotes();
    dialog.replaceChildren(h('div', {},
      h('button', { class: 'close', onclick: () => dialog.close(), 'aria-label': 'Close' }, '✕'),
      h('h2', {}, d.name),
      h('div', { class: 'meta' }, badges(d), d.countries.join(' · ')),
      d.aka.length ? h('p', { class: 'muted' }, `Also written: ${d.aka.join(', ')}`) : null,
      d.regions.length ? h('p', { class: 'muted' }, `Region / community per the lists: ${d.regions.join(', ')}`) : null,
      d.diet === 'unknown' ? h('p', { class: 'muted small' }, 'The lists do not say whether this is vegetarian.') : null,
      h('h3', {}, 'Where people love it'),
      d.topPlaces.length ? h('ul', {}, d.topPlaces.map((p) => h('li', {}, `${p.label}: ${p.voters} ${p.voters === 1 ? 'person' : 'people'}`))) : h('p', { class: 'muted' }, 'No votes yet.'),
      voteBox,
      h('h3', {}, 'Source (Wikipedia, CC BY-SA 4.0)'),
      h('ul', { class: 'sources' }, d.sources.map((s) => h('li', {},
        h('a', { href: s.url, target: '_blank', rel: 'noopener' }, s.title),
        ` as “${s.listed_as}” · `, h('a', { href: s.history_url, target: '_blank', rel: 'noopener' }, 'authors'),
        ' · ', h('a', { href: s.license_url, target: '_blank', rel: 'noopener' }, s.license)))),
      h('p', { class: 'small muted' }, h('a', { href: d.wikipediaSearch, target: '_blank', rel: 'noopener' }, `Search Wikipedia for “${d.name}”`))));
  } catch (e) { dialog.replaceChildren(h('button', { class: 'close', onclick: () => dialog.close() }, '✕'), h('div', { class: 'note error' }, e.message)); }
}
dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });

// ---------------- profile / join ----------------
function profileForm({ creating, me }) {
  const st = { stayed: me ? me.stayed.map((p) => placeText(p)) : [] };
  const u = creating && h('input', { type: 'text', name: 'username', autocomplete: 'username', required: true, minlength: 3, maxlength: 30 });
  const pw = creating && h('input', { type: 'password', name: 'password', autocomplete: 'new-password', required: true, minlength: 8 });
  const from = h('input', { type: 'text', list: 'places-list', required: true, value: me ? placeText(me.from) : '', placeholder: 'e.g. Kochi, Kerala, India', autocomplete: 'off' });
  const stayInput = h('input', { type: 'text', list: 'places-list', placeholder: 'Add a place, e.g. Bangalore, Karnataka, India', autocomplete: 'off' });
  const tagBox = h('div', {});
  const drawTags = () => tagBox.replaceChildren(...st.stayed.map((t, i) => h('span', { class: 'tag' }, t, h('button', { type: 'button', 'aria-label': `Remove ${t}`, onclick: () => { st.stayed.splice(i, 1); drawTags(); } }, '×'))));
  const addStay = () => { const v = stayInput.value.trim(); if (v && !st.stayed.includes(v)) st.stayed.push(v); stayInput.value = ''; drawTags(); };
  stayInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addStay(); } });
  drawTags();
  const spice = h('input', { type: 'range', min: 1, max: 5, step: 1, value: me ? me.spice : 3 });
  const spiceOut = h('output', {}, SPICE[spice.value]);
  spice.addEventListener('input', () => (spiceOut.textContent = SPICE[spice.value]));
  const diet = h('select', {}, app.meta.diets.map((d) => h('option', { value: d, selected: me && me.diet === d }, cap(d))));
  const tastes = app.meta.tastes.map((t) => ({ t, box: h('input', { type: 'checkbox', checked: !!(me && me.tastes.includes(t)) }) }));
  const msg = h('div', {});
  const field = (label, el, hint) => h('div', {}, h('label', {}, label), el, hint && h('div', { class: 'small muted' }, hint));
  const form = h('form', { class: 'card stack', onsubmit: async (e) => {
    e.preventDefault(); addStay(); msg.replaceChildren();
    try {
      const fromP = parsePlace(from.value); if (!fromP) throw new Error('Tell us where you are from.');
      const body = { from: fromP, stayed: st.stayed.map(parsePlace), spice: Number(spice.value), diet: diet.value, tastes: tastes.filter((x) => x.box.checked).map((x) => x.t) };
      if (creating) { body.username = u.value; body.password = pw.value; }
      app.me = await api(creating ? 'POST' : 'PUT', creating ? '/api/register' : '/api/me', body);
      updateNav(); location.hash = creating ? '#/' : '#/me'; render();
      if (!creating) msg.replaceChildren(h('div', { class: 'note' }, 'Saved.'));
    } catch (err) { showError(msg, err); }
  } },
    creating && h('div', { class: 'two' }, field('Username', u), field('Password', pw, 'At least 8 characters')),
    field('Where are you from?', from, 'City, State, Country. A state is fine: “Kerala, India”.'),
    h('div', {}, h('label', {}, 'Everywhere you have lived'), stayInput, h('button', { type: 'button', onclick: addStay }, 'Add place'), tagBox,
      h('div', { class: 'small muted' }, 'You can only vote for foods as eaten in these places, which keeps “best in Bangalore” honest. Your home town is included automatically.')),
    h('div', {}, h('label', {}, 'Spice tolerance'), h('div', { class: 'spice' }, spice, spiceOut)),
    h('div', { class: 'two' }, field('Diet', diet), h('div', {}, h('label', {}, 'What do you crave?'), h('div', { class: 'checks' }, tastes.map((x) => h('label', {}, x.box, cap(x.t)))))),
    h('button', { class: 'primary', type: 'submit' }, creating ? 'Create my account' : 'Save changes'),
    msg);
  return form;
}

function meView() {
  if (app.me) {
    const msg = h('div', {});
    return h('div', { class: 'stack' },
      h('h1', {}, `Hello, ${app.me.username}`),
      h('p', { class: 'lede' }, `You have voted for ${app.me.votes} ${app.me.votes === 1 ? 'dish' : 'dishes'}. Your profile is only ever used in anonymous totals: nobody sees who voted for what.`),
      profileForm({ creating: false, me: app.me }),
      h('div', { class: 'card' },
        h('button', { onclick: async () => { await api('POST', '/api/logout'); app.me = null; updateNav(); location.hash = '#/'; render(); } }, 'Log out'),
        h('h3', {}, 'Delete my account'), h('p', { class: 'muted small' }, 'Removes your profile and all your votes.'),
        h('form', { onsubmit: async (e) => { e.preventDefault(); try { await api('DELETE', '/api/me', { password: e.target.pw.value }); app.me = null; updateNav(); location.hash = '#/'; render(); } catch (err) { showError(msg, err); } } },
          h('input', { type: 'password', name: 'pw', placeholder: 'Confirm with your password', autocomplete: 'current-password', required: true }), ' ', h('button', { type: 'submit' }, 'Delete'), msg)));
  }
  const loginMsg = h('div', {});
  return h('div', { class: 'stack' },
    h('h1', {}, 'Join the table'),
    h('p', { class: 'lede' }, 'Tell us where you are from, where you have lived and how you like your food. Then vote for what you love.'),
    profileForm({ creating: true }),
    h('form', { class: 'card stack', onsubmit: async (e) => { e.preventDefault(); try { app.me = await api('POST', '/api/login', { username: e.target.username.value, password: e.target.password.value }); updateNav(); location.hash = '#/'; render(); } catch (err) { showError(loginMsg, err); } } },
      h('h3', {}, 'Already have an account?'),
      h('div', { class: 'two' }, h('input', { type: 'text', name: 'username', placeholder: 'Username', autocomplete: 'username', required: true }), h('input', { type: 'password', name: 'password', placeholder: 'Password', autocomplete: 'current-password', required: true })),
      h('div', {}, h('button', { type: 'submit' }, 'Log in')), loginMsg));
}

// ---------------- sources ----------------
async function sourcesView() {
  const host = h('div', {}, h('h1', {}, 'Sources and attribution'),
    h('p', { class: 'lede' }, 'Every dish in this app was read from one or more of the Wikipedia pages below. Wikipedia text is licensed CC BY-SA 4.0 and written by its volunteer editors; the “authors” link on each page lists every contributor. Names were normalised (spelling variants merged, a few non-dishes such as brands and generic ingredients dropped), and nothing else was added to a dish except the vote counts that you contribute.'));
  try {
    const list = await api('GET', '/api/sources');
    host.append(h('div', { class: 'card' }, h('table', {},
      h('thead', {}, h('tr', {}, ['Wikipedia page', 'Entries read', 'Authors', 'License'].map((t) => h('th', {}, t)))),
      h('tbody', {}, list.map((s) => h('tr', {},
        h('td', {}, h('a', { href: s.url, target: '_blank', rel: 'noopener' }, s.title), h('div', { class: 'small muted' }, `copy read ${s.copy_fetched}`)),
        h('td', {}, s.entries_read),
        h('td', {}, h('a', { href: s.history_url, target: '_blank', rel: 'noopener' }, 'edit history')),
        h('td', {}, h('a', { href: s.license_url, target: '_blank', rel: 'noopener' }, s.license))))))));
    host.append(h('p', { class: 'small muted' }, 'Because the lists were read through a text extractor rather than the live API, a few entries may differ from the current page. Vegetarian flags are only shown where the extract stated one; “unknown” means the list did not say.'));
  } catch (e) { showError(host, e); }
  return host;
}

// ---------------- router ----------------
function updateNav() {
  document.getElementById('nav-me').textContent = app.me ? app.me.username : 'Join / log in';
  const key = (location.hash.replace('#/', '').split('?')[0] || 'explore');
  document.querySelectorAll('nav a').forEach((a) => a.classList.toggle('active', a.dataset.nav === (key === '' ? 'explore' : key)));
}
async function render() {
  updateNav();
  const route = location.hash.replace('#/', '').split('?')[0];
  view.replaceChildren(h('div', { class: 'empty' }, 'Loading…'));
  try {
    const node = route === 'dishes' ? dishesView() : route === 'me' ? meView() : route === 'sources' ? await sourcesView() : exploreView();
    view.replaceChildren(node, placeOptions());
  } catch (e) { showError(view, e); }
}
window.addEventListener('hashchange', render);

(async () => {
  try {
    [app.meta, app.me, app.places] = await Promise.all([api('GET', '/api/meta'), api('GET', '/api/me'), api('GET', '/api/places')]);
    render();
  } catch (e) { showError(view, e); }
})();
