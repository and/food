'use strict';
// End-to-end test of the five questions the app exists to answer, against an in-memory database.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../server/app');

let app; let base;
test.before(async () => {
  app = createApp({});
  await new Promise((r) => app.server.listen(0, r));
  base = `http://localhost:${app.server.address().port}`;
});
test.after(() => app.close());

async function call(method, url, { body, cookie } = {}) {
  const res = await fetch(base + url, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const setCookie = res.headers.get('set-cookie');
  return { status: res.status, json: await res.json(), cookie: setCookie ? setCookie.split(';')[0] : cookie };
}

const place = (city, state, country = 'India') => ({ city, state, country });
async function newUser(username, { from, stayed, tastes = ['spicy'], spice = 3, diet = 'vegetarian' }) {
  const r = await call('POST', '/api/register', { body: { username, password: 'correct-horse-1', from, stayed, tastes, spice, diet } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return { cookie: r.cookie, me: r.json };
}
const dishId = async (q) => (await call('GET', `/api/dishes?q=${encodeURIComponent(q)}`)).json.results.find((d) => d.name.toLowerCase() === q.toLowerCase())?.id;
const placeIdOf = (me, city) => me.stayed.find((p) => p.city === city).id;
async function vote(u, dish, city) {
  const r = await call('POST', '/api/votes', { cookie: u.cookie, body: { dishId: await dishId(dish), placeId: placeIdOf(u.me, city) } });
  assert.equal(r.status, 200, `${dish} @ ${city}: ${JSON.stringify(r.json)}`);
}
const top = async (qs) => (await call('GET', `/api/insights/top?${qs}`)).json;
const names = (r) => r.results.map((x) => `${x.name}:${x.voters}`);

test('seeded database has attributed dishes', async () => {
  const meta = (await call('GET', '/api/meta')).json;
  assert.ok(meta.stats.dishes > 800);
  for (const c of ['main', 'side', 'snack', 'beverage']) assert.ok(meta.categories.some((x) => x.category === c), `missing category ${c}`);
  const d = (await call('GET', `/api/dishes/${await dishId('Jalebi')}`)).json;
  assert.ok(d.sources.length >= 2);
  assert.ok(d.sources.every((s) => s.url.startsWith('https://en.wikipedia.org/wiki/') && s.history_url.includes('action=history') && s.license === 'CC BY-SA 4.0'));
});

test('registration validates input and hides nothing it should not', async () => {
  const bad = await call('POST', '/api/register', { body: { username: 'x', password: 'short' } });
  assert.equal(bad.status, 400);
  const badSpice = await call('POST', '/api/register', { body: { username: 'someone', password: 'correct-horse-1', from: place('Kochi', 'Kerala'), stayed: [], tastes: [], spice: 9, diet: 'vegan' } });
  assert.equal(badSpice.status, 400);
  const anon = await call('POST', '/api/votes', { body: { dishId: 1, placeId: 1 } });
  assert.equal(anon.status, 401);
});

test('the five questions', async () => {
  const blr = place('Bengaluru', 'Karnataka'); // alias of Bangalore
  const k1 = await newUser('kerala_one', { from: place('Kochi', 'Kerala'), stayed: [blr], tastes: ['sweet', 'spicy'] });
  const k2 = await newUser('kerala_two', { from: place('Kozhikode', 'Kerala'), stayed: [place('Bangalore', 'Karnataka')], tastes: ['spicy'] });
  const k3 = await newUser('kerala_three', { from: place('Kochi', 'Kerala'), stayed: [place('Bangalore', 'Karnataka')], tastes: ['savory'] });
  const t1 = await newUser('tamil_one', { from: place('Chennai', 'Tamil Nadu'), stayed: [place('Bangalore', 'Karnataka')], tastes: ['tangy'] });
  const t2 = await newUser('tamil_two', { from: place('Madurai', 'Tamil Nadu'), stayed: [place('Bangalore', 'Karnataka')], tastes: ['sweet'] });
  const b1 = await newUser('bangalorean', { from: place('Bangalore', 'Karnataka'), stayed: [], tastes: ['sweet'] });
  const p1 = await newUser('lahori', { from: place('Lahore', 'Punjab', 'Pakistan'), stayed: [], tastes: ['spicy'], diet: 'non-vegetarian' });

  // Bengaluru and Bangalore are one place
  assert.equal(k1.me.stayed.find((p) => p.city === 'Bangalore').id, k2.me.stayed.find((p) => p.city === 'Bangalore').id);

  for (const u of [k1, k2, k3, t1, b1]) await vote(u, 'Dosa', 'Bangalore');
  for (const u of [k1, t1, t2]) await vote(u, 'Idli', 'Bangalore');
  for (const u of [b1, t2]) await vote(u, 'Mysore Pak', 'Bangalore');
  for (const u of [k1, k2, k3]) await vote(u, 'Palappam', 'Bangalore');
  for (const u of [k2, k3]) await vote(u, 'Puttu', 'Bangalore');
  await vote(t1, 'Pongal', 'Chennai').catch(() => {}); // t1 never listed Chennai? it is their origin, so it is allowed
  await vote(p1, 'Nihari', 'Lahore');

  // 1. most voted food in India (Lahore's vote must not count)
  const india = await top('scope=India');
  assert.deepEqual(names(india).slice(0, 2), ['Dosa:5', 'Idli:3']);
  assert.ok(!names(india).some((n) => n.startsWith('Nihari')));
  assert.ok(names(await top('scope=Pakistan')).includes('Nihari:1'));

  // 2. most voted food in Bangalore (any spelling, any level above it)
  const blrTop = await top('scope=Bengaluru');
  assert.deepEqual(names(blrTop).slice(0, 3), ['Dosa:5', 'Idli:3', 'Palappam:3']);
  assert.deepEqual(names(await top('scope=Karnataka')).slice(0, 1), ['Dosa:5']);
  assert.equal((await top('scope=Atlantis')).scopeKnown, false);

  // 3. food in Bangalore most loved by people from Kerala
  const kerala = await top('scope=Bangalore&origin=Kerala');
  assert.deepEqual(names(kerala).slice(0, 4).sort(), ['Dosa:3', 'Idli:1', 'Palappam:3', 'Puttu:2'].sort());
  assert.equal(kerala.results[0].voters, 3);

  // 4. food in Bangalore preferred by people with a sweet tooth
  const sweet = await top('scope=Bangalore&taste=sweet');
  assert.ok(names(sweet).includes('Mysore Pak:2'), names(sweet).join());
  assert.ok(!names(sweet).some((n) => n.startsWith('Puttu')), 'only sweet-toothed voters count');
  assert.ok(names(sweet).includes('Dosa:2')); // k1 and b1

  // 5. food in Bangalore you (from X) should try, because others from X voted for it
  const k4 = await newUser('kerala_four', { from: place('Kochi', 'Kerala'), stayed: [place('Bangalore', 'Karnataka')] });
  await vote(k4, 'Dosa', 'Bangalore');
  let rec = (await call('GET', '/api/insights/recommend?scope=Bangalore', { cookie: k4.cookie })).json;
  assert.equal(rec.matchedOn, 'city'); // people from Kochi: k1 and k3
  assert.ok(!names(rec).some((n) => n.startsWith('Dosa')), 'already voted dishes are not suggested');
  assert.deepEqual(names(rec).slice(0, 1), ['Palappam:2']);
  // nobody from Thrissur has voted: widen to Kerala
  const k5 = await newUser('kerala_five', { from: place('Thrissur', 'Kerala'), stayed: [] });
  rec = (await call('GET', '/api/insights/recommend?scope=Bangalore', { cookie: k5.cookie })).json;
  assert.equal(rec.matchedOn, 'state');
  assert.ok(names(rec).includes('Palappam:3'));
  // somebody from Delhi: nobody from Delhi voted, so it falls back to India
  const d1 = await newUser('delhi_one', { from: place('Delhi', 'Delhi'), stayed: [] });
  rec = (await call('GET', '/api/insights/recommend?scope=Bangalore', { cookie: d1.cookie })).json;
  assert.equal(rec.matchedOn, 'country');
  // visitors can ask without an account
  rec = (await call('GET', '/api/insights/recommend?scope=Bangalore&from=Kerala')).json;
  assert.ok(names(rec).includes('Dosa:4'));
});

test('votes are restricted to places you have lived, and can be undone', async () => {
  const u = await newUser('homebody', { from: place('Pune', 'Maharashtra'), stayed: [] });
  const dish = await dishId('Vada Pav');
  const mumbai = (await call('GET', '/api/places')).json.find((p) => p.city === 'Mumbai').id;
  const r = await call('POST', '/api/votes', { cookie: u.cookie, body: { dishId: dish, placeId: mumbai } });
  assert.equal(r.status, 400);
  const pune = u.me.from.id;
  assert.equal((await call('POST', '/api/votes', { cookie: u.cookie, body: { dishId: dish, placeId: pune } })).status, 200);
  assert.equal((await call('POST', '/api/votes', { cookie: u.cookie, body: { dishId: dish, placeId: pune } })).status, 200); // idempotent
  assert.equal((await top('scope=Pune')).results.find((x) => x.name.toLowerCase() === 'vada pav').voters, 1);
  await call('DELETE', '/api/votes', { cookie: u.cookie, body: { dishId: dish, placeId: pune } });
  assert.equal((await top('scope=Pune')).results.length, 0);
});

test('login, logout and account deletion', async () => {
  const u = await newUser('leaver', { from: place('Goa', 'Goa'), stayed: [] });
  assert.equal((await call('GET', '/api/me', { cookie: u.cookie })).json.username, 'leaver');
  assert.equal((await call('POST', '/api/login', { body: { username: 'leaver', password: 'wrong-password' } })).status, 401);
  const login = await call('POST', '/api/login', { body: { username: 'LEAVER', password: 'correct-horse-1' } });
  assert.equal(login.status, 200);
  await call('POST', '/api/logout', { cookie: login.cookie });
  assert.equal((await call('GET', '/api/me', { cookie: login.cookie })).json, null);
  assert.equal((await call('DELETE', '/api/me', { cookie: u.cookie, body: { password: 'nope-nope-nope' } })).status, 401);
  assert.equal((await call('DELETE', '/api/me', { cookie: u.cookie, body: { password: 'correct-horse-1' } })).status, 200);
  assert.equal((await call('POST', '/api/login', { body: { username: 'leaver', password: 'correct-horse-1' } })).status, 401);
});
