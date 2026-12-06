'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { normalizePlace } = require('./places');

const DATA = path.join(__dirname, '..', 'data');

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS sources (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, url TEXT NOT NULL, history_url TEXT NOT NULL,
  license TEXT NOT NULL, license_url TEXT NOT NULL, country TEXT, copy_fetched TEXT, entries_read INTEGER
);
CREATE TABLE IF NOT EXISTS dishes (
  id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT NOT NULL UNIQUE, name TEXT NOT NULL, aka TEXT NOT NULL DEFAULT '[]',
  category TEXT NOT NULL, diet TEXT NOT NULL DEFAULT 'unknown', alcoholic INTEGER NOT NULL DEFAULT 0,
  countries TEXT NOT NULL DEFAULT '[]', regions TEXT NOT NULL DEFAULT '[]'
);
CREATE INDEX IF NOT EXISTS dishes_category ON dishes(category);
CREATE TABLE IF NOT EXISTS dish_sources (
  dish_id INTEGER NOT NULL REFERENCES dishes(id) ON DELETE CASCADE,
  source_id TEXT NOT NULL REFERENCES sources(id), listed_as TEXT NOT NULL,
  PRIMARY KEY (dish_id, source_id)
);
CREATE TABLE IF NOT EXISTS places (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  city TEXT NOT NULL DEFAULT '', state TEXT NOT NULL DEFAULT '', country TEXT NOT NULL,
  city_n TEXT NOT NULL DEFAULT '', state_n TEXT NOT NULL DEFAULT '', country_n TEXT NOT NULL,
  UNIQUE (city_n, state_n, country_n)
);
CREATE INDEX IF NOT EXISTS places_city ON places(city_n);
CREATE INDEX IF NOT EXISTS places_state ON places(state_n);
CREATE INDEX IF NOT EXISTS places_country ON places(country_n);
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  pw_salt TEXT NOT NULL, pw_hash TEXT NOT NULL,
  spice INTEGER NOT NULL CHECK (spice BETWEEN 1 AND 5), diet TEXT NOT NULL,
  origin_place_id INTEGER NOT NULL REFERENCES places(id), created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS user_tastes (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, taste TEXT NOT NULL, PRIMARY KEY (user_id, taste)
);
CREATE TABLE IF NOT EXISTS user_places (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, place_id INTEGER NOT NULL REFERENCES places(id),
  PRIMARY KEY (user_id, place_id)
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS votes (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  dish_id INTEGER NOT NULL REFERENCES dishes(id) ON DELETE CASCADE,
  place_id INTEGER NOT NULL REFERENCES places(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, dish_id, place_id)
);
CREATE INDEX IF NOT EXISTS votes_dish ON votes(dish_id);
CREATE INDEX IF NOT EXISTS votes_place ON votes(place_id);
`;

function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(SCHEMA);
  return db;
}

function tx(db, fn) {
  db.exec('BEGIN');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}

// Find-or-create a place; returns its id.
function placeId(db, input) {
  const p = normalizePlace(input);
  const found = db.prepare('SELECT id FROM places WHERE city_n=? AND state_n=? AND country_n=?').get(p.city_n, p.state_n, p.country_n);
  if (found) return Number(found.id);
  const r = db.prepare('INSERT INTO places (city,state,country,city_n,state_n,country_n) VALUES (?,?,?,?,?,?)')
    .run(p.city, p.state, p.country, p.city_n, p.state_n, p.country_n);
  return Number(r.lastInsertRowid);
}

// Idempotent: dishes are keyed by slug so ids (and the votes pointing at them) survive a re-seed.
function seed(db) {
  const dishes = JSON.parse(fs.readFileSync(path.join(DATA, 'dishes.seed.json'), 'utf8'));
  const sources = JSON.parse(fs.readFileSync(path.join(DATA, 'sources.json'), 'utf8'));
  const places = JSON.parse(fs.readFileSync(path.join(DATA, 'places.seed.json'), 'utf8'));
  tx(db, () => {
    const upSrc = db.prepare(`INSERT INTO sources (id,title,url,history_url,license,license_url,country,copy_fetched,entries_read) VALUES (?,?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET title=excluded.title,url=excluded.url,history_url=excluded.history_url,license=excluded.license,
      license_url=excluded.license_url,country=excluded.country,copy_fetched=excluded.copy_fetched,entries_read=excluded.entries_read`);
    for (const s of sources) upSrc.run(s.id, s.title, s.url, s.historyUrl, s.license, s.licenseUrl, s.country, s.copyFetched, s.entriesRead);
    const upDish = db.prepare(`INSERT INTO dishes (slug,name,aka,category,diet,alcoholic,countries,regions) VALUES (?,?,?,?,?,?,?,?)
      ON CONFLICT(slug) DO UPDATE SET name=excluded.name,aka=excluded.aka,category=excluded.category,diet=excluded.diet,
      alcoholic=excluded.alcoholic,countries=excluded.countries,regions=excluded.regions RETURNING id`);
    const delSrc = db.prepare('DELETE FROM dish_sources WHERE dish_id=?');
    const insSrc = db.prepare('INSERT INTO dish_sources (dish_id,source_id,listed_as) VALUES (?,?,?)');
    for (const d of dishes) {
      const row = upDish.get(d.slug, d.name, JSON.stringify(d.aka), d.category, d.diet, d.alcoholic ? 1 : 0, JSON.stringify(d.countries), JSON.stringify(d.regions));
      delSrc.run(row.id);
      for (const s of d.sources) insSrc.run(row.id, s.source, s.listedAs);
    }
    for (const [city, state, country] of places) placeId(db, { city, state, country });
  });
}

module.exports = { openDb, seed, tx, placeId };
