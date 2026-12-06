'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { openDb, seed, tx, placeId } = require('./db');
const P = require('./places');
const { HttpError } = P;

const PUBLIC = path.join(__dirname, '..', 'public');
const DIETS = ['vegetarian', 'eggetarian', 'non-vegetarian', 'vegan', 'jain', 'pescatarian'];
const TASTES = ['sweet', 'spicy', 'tangy', 'salty', 'savory', 'bitter', 'smoky', 'creamy'];
const SESSION_DAYS = 30;
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const hashPw = (pw, salt) => crypto.scryptSync(pw, salt, 64).toString('hex');
const num = (v) => (typeof v === 'bigint' ? Number(v) : v);
const rows = (arr) => arr.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, num(v)])));

function createApp({ dbPath = ':memory:', secureCookie = false } = {}) {
  const db = openDb(dbPath);
  seed(db);
  const attempts = new Map(); // login throttling: key -> [timestamps]

  // ---------- helpers ----------
  const placeLabel = (p) => [p.city, p.state, p.country].filter(Boolean).join(', ');
  const getPlace = (id) => db.prepare('SELECT id,city,state,country FROM places WHERE id=?').get(id);

  function publicUser(u) {
    const origin = getPlace(u.origin_place_id);
    const stayed = db.prepare('SELECT p.id,p.city,p.state,p.country FROM user_places up JOIN places p ON p.id=up.place_id WHERE up.user_id=? ORDER BY p.country,p.state,p.city').all(u.id);
    const tastes = db.prepare('SELECT taste FROM user_tastes WHERE user_id=? ORDER BY taste').all(u.id).map((r) => r.taste);
    const votes = num(db.prepare('SELECT COUNT(*) c FROM votes WHERE user_id=?').get(u.id).c);
    return {
      id: num(u.id), username: u.username, spice: u.spice, diet: u.diet, tastes, votes,
      from: { ...rows([origin])[0], label: placeLabel(origin) },
      stayed: rows(stayed).map((p) => ({ ...p, label: placeLabel(p) })),
    };
  }

  function validateProfile(b, { creating }) {
    const out = {};
    if (creating || b.spice !== undefined) {
      const s = Number(b.spice);
      if (!Number.isInteger(s) || s < 1 || s > 5) throw new HttpError(400, 'spice tolerance must be a whole number from 1 to 5');
      out.spice = s;
    }
    if (creating || b.diet !== undefined) {
      if (!DIETS.includes(b.diet)) throw new HttpError(400, `diet must be one of: ${DIETS.join(', ')}`);
      out.diet = b.diet;
    }
    if (creating || b.tastes !== undefined) {
      const t = Array.isArray(b.tastes) ? [...new Set(b.tastes)] : null;
      if (!t || t.some((x) => !TASTES.includes(x))) throw new HttpError(400, `tastes must be a list from: ${TASTES.join(', ')}`);
      out.tastes = t;
    }
    if (creating || b.from !== undefined) {
      if (!b.from || typeof b.from !== 'object') throw new HttpError(400, 'tell us where you are from');
      P.normalizePlace(b.from);
      out.from = b.from;
    }
    if (creating || b.stayed !== undefined) {
      if (!Array.isArray(b.stayed) || b.stayed.length > 30) throw new HttpError(400, 'stayed must be a list of up to 30 places');
      b.stayed.forEach((p) => { if (!p || typeof p !== 'object') throw new HttpError(400, 'invalid place in stayed'); P.normalizePlace(p); });
      out.stayed = b.stayed;
    }
    return out;
  }

  function saveProfile(userId, p) {
    if (p.spice !== undefined || p.diet !== undefined || p.from !== undefined) {
      const cur = db.prepare('SELECT spice,diet,origin_place_id FROM users WHERE id=?').get(userId);
      db.prepare('UPDATE users SET spice=?, diet=?, origin_place_id=? WHERE id=?')
        .run(p.spice ?? cur.spice, p.diet ?? cur.diet, p.from ? placeId(db, p.from) : cur.origin_place_id, userId);
    }
    if (p.tastes) {
      db.prepare('DELETE FROM user_tastes WHERE user_id=?').run(userId);
      p.tastes.forEach((t) => db.prepare('INSERT INTO user_tastes (user_id,taste) VALUES (?,?)').run(userId, t));
    }
    if (p.stayed || p.from) {
      const u = db.prepare('SELECT origin_place_id FROM users WHERE id=?').get(userId);
      const ids = new Set(p.stayed ? p.stayed.map((x) => placeId(db, x)) : db.prepare('SELECT place_id FROM user_places WHERE user_id=?').all(userId).map((r) => num(r.place_id)));
      ids.add(num(u.origin_place_id)); // where you are from is a place you have lived in
      db.prepare('DELETE FROM user_places WHERE user_id=?').run(userId);
      ids.forEach((id) => db.prepare('INSERT INTO user_places (user_id,place_id) VALUES (?,?)').run(userId, id));
    }
  }

  function startSession(res, userId) {
    const token = crypto.randomBytes(32).toString('hex');
    db.prepare('INSERT INTO sessions (token_hash,user_id,expires_at) VALUES (?,?,?)').run(sha(token), userId, Date.now() + SESSION_DAYS * 864e5);
    const flags = `HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_DAYS * 86400}${secureCookie ? '; Secure' : ''}`;
    res.setHeader('Set-Cookie', `sid=${token}; ${flags}`);
  }

  function currentUser(req) {
    const m = /(?:^|;\s*)sid=([a-f0-9]{64})/.exec(req.headers.cookie || '');
    if (!m) return null;
    const s = db.prepare('SELECT user_id,expires_at FROM sessions WHERE token_hash=?').get(sha(m[1]));
    if (!s) return null;
    if (num(s.expires_at) < Date.now()) { db.prepare('DELETE FROM sessions WHERE token_hash=?').run(sha(m[1])); return null; }
    return db.prepare('SELECT * FROM users WHERE id=?').get(s.user_id) || null;
  }
  const requireUser = (req) => { const u = currentUser(req); if (!u) throw new HttpError(401, 'please log in'); return u; };

  function throttle(key) {
    const now = Date.now();
    const list = (attempts.get(key) || []).filter((t) => now - t < 10 * 60e3);
    if (list.length >= 10) throw new HttpError(429, 'too many attempts, try again in a few minutes');
    list.push(now); attempts.set(key, list);
  }

  // ---------- insights ----------
  // A place filter that matches a name at any level. "Bangalore", "Karnataka" and "India" all work,
  // and "Hyderabad, India" narrows an ambiguous name.
  function placeCond(alias, text, params) {
    const parts = String(text).split(',').map((x) => x.trim()).filter(Boolean);
    if (!parts.length || parts.length > 3) throw new HttpError(400, 'give a place such as "Bangalore", "Karnataka" or "Hyderabad, India"');
    const conds = parts.map((part) => {
      params.push(P.city(part), P.state(part), P.country(part));
      return `(${alias}.city_n=? OR ${alias}.state_n=? OR ${alias}.country_n=?)`;
    });
    return conds.join(' AND ');
  }

  function insights(q, { excludeUserId = null, originExact = null } = {}) {
    const where = []; const params = [];
    if (q.scope) where.push(placeCond('vp', q.scope, params));
    if (originExact) { where.push(originExact.sql); params.push(...originExact.params); }
    else if (q.origin) where.push(placeCond('op', q.origin, params));
    if (q.taste) { if (!TASTES.includes(q.taste)) throw new HttpError(400, 'unknown taste'); where.push('EXISTS (SELECT 1 FROM user_tastes t WHERE t.user_id=u.id AND t.taste=?)'); params.push(q.taste); }
    if (q.diet) { if (!DIETS.includes(q.diet)) throw new HttpError(400, 'unknown diet'); where.push('u.diet=?'); params.push(q.diet); }
    if (q.spiceMin) { where.push('u.spice>=?'); params.push(Number(q.spiceMin)); }
    if (q.spiceMax) { where.push('u.spice<=?'); params.push(Number(q.spiceMax)); }
    if (q.category) { where.push('d.category=?'); params.push(q.category); }
    if (q.country) { where.push('d.countries LIKE ?'); params.push(`%"${String(q.country).replace(/[%_"\\]/g, '')}"%`); }
    if (q.noAlcohol === '1') where.push('d.alcoholic=0');
    if (excludeUserId) { where.push('u.id<>?'); params.push(excludeUserId); where.push('d.id NOT IN (SELECT dish_id FROM votes WHERE user_id=?)'); params.push(excludeUserId); }
    const limit = Math.min(Math.max(parseInt(q.limit, 10) || 20, 1), 100);
    const sql = `SELECT d.id,d.name,d.category,d.diet,d.alcoholic,COUNT(DISTINCT v.user_id) AS voters
      FROM votes v JOIN dishes d ON d.id=v.dish_id JOIN users u ON u.id=v.user_id
      JOIN places vp ON vp.id=v.place_id JOIN places op ON op.id=u.origin_place_id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''} GROUP BY d.id ORDER BY voters DESC, d.name LIMIT ?`;
    const list = rows(db.prepare(sql).all(...params, limit));
    let scopeKnown = true;
    if (q.scope) { const sp = []; const cond = placeCond('vp', q.scope, sp); scopeKnown = num(db.prepare(`SELECT COUNT(*) c FROM places vp WHERE ${cond}`).get(...sp).c) > 0; }
    return { scope: q.scope || null, scopeKnown, results: list };
  }

  function recommend(q, user) {
    if (!q.scope) throw new HttpError(400, 'scope is required, e.g. ?scope=Bangalore');
    if (q.from) return { from: q.from, matchedOn: 'text', ...insights({ ...q, origin: q.from }, { excludeUserId: user ? num(user.id) : null }) };
    if (!user) throw new HttpError(400, 'log in, or pass ?from=<where you are from>');
    const origin = getPlace(user.origin_place_id);
    // widen from "people from my city" to "my state" to "my country" until there is something to show
    const levels = [];
    if (origin.city) levels.push(['city', 'op.city_n=? AND op.state_n=? AND op.country_n=?', [P.city(origin.city), P.state(origin.state), P.country(origin.country)]]);
    if (origin.state) levels.push(['state', 'op.state_n=? AND op.country_n=?', [P.state(origin.state), P.country(origin.country)]]);
    levels.push(['country', 'op.country_n=?', [P.country(origin.country)]]);
    for (const [level, sql, params] of levels) {
      const r = insights(q, { excludeUserId: num(user.id), originExact: { sql, params } });
      if (r.results.length) return { from: placeLabel(origin), matchedOn: level, ...r };
    }
    return { from: placeLabel(origin), matchedOn: null, scope: q.scope, scopeKnown: true, results: [] };
  }

  // ---------- routes ----------
  const routes = [];
  const route = (method, pattern, fn) => routes.push({ method, re: new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), fn });

  route('GET', '/api/meta', () => ({
    diets: DIETS, tastes: TASTES,
    categories: db.prepare('SELECT category, COUNT(*) n FROM dishes GROUP BY category ORDER BY n DESC').all().map((r) => ({ category: r.category, n: num(r.n) })),
    countries: ['Bangladesh', 'Bhutan', 'India', 'Maldives', 'Nepal', 'Pakistan', 'Sri Lanka'],
    stats: { dishes: num(db.prepare('SELECT COUNT(*) c FROM dishes').get().c), users: num(db.prepare('SELECT COUNT(*) c FROM users').get().c), votes: num(db.prepare('SELECT COUNT(*) c FROM votes').get().c) },
  }));

  route('GET', '/api/sources', () => rows(db.prepare('SELECT * FROM sources ORDER BY title').all()));

  route('GET', '/api/places', () => rows(db.prepare('SELECT id,city,state,country FROM places ORDER BY country,state,city').all())
    .map((p) => ({ ...p, label: placeLabel(p) })));

  route('POST', '/api/register', ({ body, res }) => {
    const username = String(body.username || '').trim();
    if (!/^[A-Za-z0-9_.-]{3,30}$/.test(username)) throw new HttpError(400, 'username must be 3-30 letters, digits, dot, dash or underscore');
    if (typeof body.password !== 'string' || body.password.length < 8 || body.password.length > 200) throw new HttpError(400, 'password must be at least 8 characters');
    const prof = validateProfile(body, { creating: true });
    if (db.prepare('SELECT 1 FROM users WHERE username=?').get(username)) throw new HttpError(409, 'that username is taken');
    const salt = crypto.randomBytes(16).toString('hex');
    const id = tx(db, () => {
      const r = db.prepare('INSERT INTO users (username,pw_salt,pw_hash,spice,diet,origin_place_id) VALUES (?,?,?,?,?,?)')
        .run(username, salt, hashPw(body.password, salt), prof.spice, prof.diet, placeId(db, prof.from));
      saveProfile(Number(r.lastInsertRowid), { tastes: prof.tastes, stayed: prof.stayed, from: prof.from });
      return Number(r.lastInsertRowid);
    });
    startSession(res, id);
    return publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(id));
  });

  route('POST', '/api/login', ({ body, res, req }) => {
    const name = String(body.username || '');
    throttle(`${req.socket.remoteAddress}|${name.toLowerCase()}`);
    const u = db.prepare('SELECT * FROM users WHERE username=?').get(name);
    const salt = u ? u.pw_salt : '00'.repeat(16);
    const given = Buffer.from(hashPw(String(body.password || ''), salt), 'hex');
    const real = Buffer.from(u ? u.pw_hash : '00'.repeat(64), 'hex');
    if (!u || !crypto.timingSafeEqual(given, real)) throw new HttpError(401, 'wrong username or password');
    startSession(res, u.id);
    return publicUser(u);
  });

  route('POST', '/api/logout', ({ req, res }) => {
    const m = /(?:^|;\s*)sid=([a-f0-9]{64})/.exec(req.headers.cookie || '');
    if (m) db.prepare('DELETE FROM sessions WHERE token_hash=?').run(sha(m[1]));
    res.setHeader('Set-Cookie', 'sid=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
    return { ok: true };
  });

  route('GET', '/api/me', ({ req }) => { const u = currentUser(req); return u ? publicUser(u) : null; });

  route('PUT', '/api/me', ({ req, body }) => {
    const u = requireUser(req);
    const prof = validateProfile(body, { creating: false });
    tx(db, () => saveProfile(num(u.id), prof));
    return publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(u.id));
  });

  route('DELETE', '/api/me', ({ req, res, body }) => {
    const u = requireUser(req);
    const given = Buffer.from(hashPw(String(body.password || ''), u.pw_salt), 'hex');
    if (!crypto.timingSafeEqual(given, Buffer.from(u.pw_hash, 'hex'))) throw new HttpError(401, 'wrong password');
    db.prepare('DELETE FROM users WHERE id=?').run(u.id); // votes, tastes, places and sessions cascade
    res.setHeader('Set-Cookie', 'sid=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
    return { ok: true };
  });

  route('GET', '/api/dishes', ({ query, req }) => {
    const where = []; const params = [];
    if (query.q) { const q = `%${String(query.q).toLowerCase().replace(/[%_\\]/g, '')}%`; where.push('(LOWER(d.name) LIKE ? OR LOWER(d.aka) LIKE ?)'); params.push(q, q); }
    if (query.category) { where.push('d.category=?'); params.push(query.category); }
    if (query.country) { where.push('d.countries LIKE ?'); params.push(`%"${String(query.country).replace(/[%_"\\]/g, '')}"%`); }
    if (query.diet === 'veg') where.push("d.diet<>'non-veg'");
    if (query.noAlcohol === '1') where.push('d.alcoholic=0');
    const limit = Math.min(Math.max(parseInt(query.limit, 10) || 40, 1), 200);
    const offset = Math.max(parseInt(query.offset, 10) || 0, 0);
    const W = where.length ? 'WHERE ' + where.join(' AND ') : '';
    const total = num(db.prepare(`SELECT COUNT(*) c FROM dishes d ${W}`).get(...params).c);
    const u = currentUser(req);
    const list = rows(db.prepare(`SELECT d.*, (SELECT COUNT(DISTINCT user_id) FROM votes WHERE dish_id=d.id) AS voters
      ${u ? ', (SELECT COUNT(*) FROM votes WHERE dish_id=d.id AND user_id=' + Number(u.id) + ') AS my_votes' : ''}
      FROM dishes d ${W} ORDER BY voters DESC, d.name LIMIT ? OFFSET ?`).all(...params, limit, offset))
      .map((d) => ({ ...d, aka: JSON.parse(d.aka), countries: JSON.parse(d.countries), regions: JSON.parse(d.regions), alcoholic: !!d.alcoholic }));
    return { total, results: list };
  });

  route('GET', '/api/dishes/:id', ({ params, req }) => {
    const d = db.prepare('SELECT * FROM dishes WHERE id=?').get(Number(params.id));
    if (!d) throw new HttpError(404, 'no such dish');
    const sources = rows(db.prepare('SELECT s.id,s.title,s.url,s.history_url,s.license,s.license_url,s.copy_fetched,ds.listed_as FROM dish_sources ds JOIN sources s ON s.id=ds.source_id WHERE ds.dish_id=? ORDER BY s.title').all(d.id));
    const where = rows(db.prepare(`SELECT p.id,p.city,p.state,p.country,COUNT(DISTINCT v.user_id) voters FROM votes v JOIN places p ON p.id=v.place_id
      WHERE v.dish_id=? GROUP BY p.id ORDER BY voters DESC LIMIT 10`).all(d.id)).map((p) => ({ ...p, label: placeLabel(p) }));
    const u = currentUser(req);
    const mine = u ? rows(db.prepare('SELECT place_id FROM votes WHERE user_id=? AND dish_id=?').all(u.id, d.id)).map((r) => r.place_id) : [];
    return { ...rows([d])[0], aka: JSON.parse(d.aka), countries: JSON.parse(d.countries), regions: JSON.parse(d.regions), alcoholic: !!d.alcoholic,
      wikipediaSearch: `https://en.wikipedia.org/w/index.php?search=${encodeURIComponent(d.name)}`, sources, topPlaces: where, myPlaceIds: mine };
  });

  route('POST', '/api/votes', ({ req, body }) => {
    const u = requireUser(req);
    const dishId = Number(body.dishId); const pid = Number(body.placeId);
    if (!db.prepare('SELECT 1 FROM dishes WHERE id=?').get(dishId)) throw new HttpError(404, 'no such dish');
    if (!db.prepare('SELECT 1 FROM user_places WHERE user_id=? AND place_id=?').get(u.id, pid)) throw new HttpError(400, 'you can vote for a food as eaten in a place you have listed as lived in');
    db.prepare('INSERT OR IGNORE INTO votes (user_id,dish_id,place_id) VALUES (?,?,?)').run(u.id, dishId, pid);
    return { ok: true };
  });

  route('DELETE', '/api/votes', ({ req, body }) => {
    const u = requireUser(req);
    db.prepare('DELETE FROM votes WHERE user_id=? AND dish_id=? AND place_id=?').run(u.id, Number(body.dishId), Number(body.placeId));
    return { ok: true };
  });

  route('GET', '/api/insights/top', ({ query }) => insights(query));
  route('GET', '/api/insights/recommend', ({ query, req }) => recommend(query, currentUser(req)));

  // ---------- http ----------
  function readBody(req) {
    return new Promise((resolve, reject) => {
      if (!['POST', 'PUT', 'DELETE'].includes(req.method)) return resolve({});
      let size = 0; const chunks = [];
      req.on('data', (c) => { size += c.length; if (size > 100e3) { reject(new HttpError(413, 'body too large')); req.destroy(); } else chunks.push(c); });
      req.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        if (!raw) return resolve({});
        if (!/^application\/json/i.test(req.headers['content-type'] || '')) return reject(new HttpError(415, 'send application/json'));
        try { resolve(JSON.parse(raw)); } catch { reject(new HttpError(400, 'invalid JSON')); }
      });
      req.on('error', reject);
    });
  }

  function serveStatic(req, res, pathname) {
    let rel = pathname === '/' ? '/index.html' : pathname;
    const file = path.normalize(path.join(PUBLIC, rel));
    if (!file.startsWith(PUBLIC + path.sep)) { res.writeHead(404); return res.end('not found'); }
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('not found'); }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
      res.end(data);
    });
  }

  const server = http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:; frame-ancestors 'none'");
    const url = new URL(req.url, 'http://localhost');
    if (!url.pathname.startsWith('/api/')) return serveStatic(req, res, decodeURIComponent(url.pathname));
    try {
      const route = routes.find((r) => r.method === req.method && r.re.test(url.pathname));
      if (!route) throw new HttpError(404, 'not found');
      const body = await readBody(req);
      const params = url.pathname.match(route.re).groups || {};
      const out = route.fn({ req, res, body, params, query: Object.fromEntries(url.searchParams) });
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(out));
    } catch (e) {
      const status = e.status || 500;
      if (status === 500) console.error(e);
      if (!res.headersSent) res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: status === 500 ? 'internal error' : e.message }));
    }
  });

  return { server, db, close: () => { server.close(); db.close(); } };
}

module.exports = { createApp, DIETS, TASTES };
