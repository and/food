'use strict';
// Place normalisation. A place is (city?, state?, country). Matching is case-insensitive and alias-aware,
// so "Bengaluru" and "Bangalore" are the same city and a query for "Karnataka" matches every Karnataka city.

const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

const CITY_ALIAS = {
  bengaluru: 'bangalore', bombay: 'mumbai', madras: 'chennai', calcutta: 'kolkata', trivandrum: 'thiruvananthapuram',
  cochin: 'kochi', mysore: 'mysuru', baroda: 'vadodara', poona: 'pune', gurgaon: 'gurugram', vizag: 'visakhapatnam',
  banaras: 'varanasi', benares: 'varanasi', calicut: 'kozhikode', mangalore: 'mangaluru', pondicherry: 'puducherry',
  panjim: 'panaji', trichy: 'tiruchirappalli', allahabad: 'prayagraj', chittagong: 'chattogram', katmandu: 'kathmandu', male: 'male',
};
const STATE_ALIAS = { orissa: 'odisha', pondicherry: 'puducherry', 'uttaranchal': 'uttarakhand', 'nct of delhi': 'delhi', 'new delhi': 'delhi', 'west bangal': 'west bengal', bengal: 'west bengal', 'tamilnadu': 'tamil nadu', kpk: 'khyber pakhtunkhwa', 'n w f p': 'khyber pakhtunkhwa', 'j k': 'jammu and kashmir' };
const COUNTRY_ALIAS = { in: 'india', ind: 'india', bharat: 'india', pk: 'pakistan', bd: 'bangladesh', np: 'nepal', lk: 'sri lanka', srilanka: 'sri lanka', bt: 'bhutan', mv: 'maldives', uk: 'united kingdom', usa: 'united states', us: 'united states', uae: 'united arab emirates' };

const city = (s) => { const n = norm(s); return CITY_ALIAS[n] || n; };
const state = (s) => { const n = norm(s); return STATE_ALIAS[n] || n; };
const country = (s) => { const n = norm(s); return COUNTRY_ALIAS[n] || n; };

const title = (s) => String(s || '').trim().replace(/\s+/g, ' ').split(' ').map((w) => (w.length > 2 || /^[A-Z]/.test(w) ? w.charAt(0).toUpperCase() + w.slice(1) : w)).join(' ');

// Canonical display for a normalised value (so "bengaluru" is shown as "Bangalore").
function normalizePlace(input) {
  const c = String((input && input.city) || '').trim();
  const s = String((input && input.state) || '').trim();
  const k = String((input && input.country) || '').trim();
  if (!k) throw new HttpError(400, 'country is required for a place');
  if (c.length > 80 || s.length > 80 || k.length > 80) throw new HttpError(400, 'place names are limited to 80 characters');
  const out = { city_n: c ? city(c) : '', state_n: s ? state(s) : '', country_n: country(k) };
  if (!out.country_n) throw new HttpError(400, 'country is required for a place');
  out.city = c ? title(out.city_n) : '';
  out.state = s ? title(out.state_n) : '';
  out.country = title(out.country_n);
  return out;
}

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

module.exports = { norm, city, state, country, normalizePlace, HttpError, title };
