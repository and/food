#!/usr/bin/env node
// Builds data/dishes.seed.json and data/sources.json from the raw Wikipedia extracts in data/raw/.
// Every dish keeps the list of Wikipedia pages it was found on (attribution, CC BY-SA 4.0).
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const RAW = path.join(ROOT, 'data', 'raw');

// priority: higher wins when two lists disagree on a dish's category.
const SOURCES = [
  { id: 'india-sweets', file: 'india-sweets.txt', page: 'List_of_Indian_sweets_and_desserts', title: 'List of Indian sweets and desserts', country: 'India', priority: 5, fetched: '2026-11-30' },
  { id: 'india-beverages', file: 'india-beverages.txt', page: 'List_of_Indian_beverages', title: 'List of Indian beverages', country: 'India', priority: 5, fetched: '2026-07-25', alcoholFlags: true },
  { id: 'india-breads', file: 'india-breads.txt', page: 'List_of_Indian_breads', title: 'List of Indian breads', country: 'India', priority: 4, fetched: '2026-07-25' },
  { id: 'india-dishes', file: 'india-dishes.txt', page: 'List_of_Indian_dishes', title: 'List of Indian dishes', country: 'India', priority: 3, fetched: '2026-10-26' },
  { id: 'pakistan-dishes', file: 'pakistan-dishes.txt', page: 'List_of_Pakistani_dishes', title: 'List of Pakistani dishes', country: 'Pakistan', priority: 3, fetched: '2026-11-30' },
  { id: 'bangladesh-dishes', file: 'bangladesh-dishes.txt', page: 'List_of_Bangladeshi_dishes', title: 'List of Bangladeshi dishes', country: 'Bangladesh', priority: 3, fetched: '2026-10-26' },
  { id: 'srilanka-dishes', file: 'srilanka-dishes.txt', page: 'Sri_Lankan_cuisine', title: 'Sri Lankan cuisine', country: 'Sri Lanka', priority: 3, fetched: '2026-11-30' },
  { id: 'nepal-dishes', file: 'nepal-dishes.txt', page: 'Nepalese_cuisine', title: 'Nepalese cuisine', country: 'Nepal', priority: 3, fetched: '2026-11-30' },
  { id: 'bhutan-dishes', file: 'bhutan-dishes.txt', page: 'Bhutanese_cuisine', title: 'Bhutanese cuisine', country: 'Bhutan', priority: 3, fetched: '2026-11-23' },
  { id: 'maldives-dishes', file: 'maldives-dishes.txt', page: 'Maldivian_cuisine', title: 'Maldivian cuisine', country: 'Maldives', priority: 3, fetched: '2026-11-09' },
  { id: 'india-snacks', file: 'india-snacks.txt', page: 'List_of_snack_foods_from_the_Indian_subcontinent', title: 'List of snack foods from the Indian subcontinent', country: 'India', priority: 1, fetched: '2026-11-30' },
];

// Generic ingredients / brands / non-dishes that appeared in the lists and are left out on purpose.
const EXCLUDE = new Set(['rice', 'brownrice', 'blackrice', 'redrice', 'ghee', 'gur', 'sandwich', 'kebab', 'noodles', 'friedrice',
  'indianbeer', 'indianbrandy', 'indianmadeforeignliquor', 'indianrum', 'indianvodka', 'indianwhisky', 'indianwine', 'lionbeer', 'oldmonk', 'solanno1',
  'blacktea', 'greentea', 'instantcoffee', 'tea', 'dal', 'dhau']);

// Spelling variants that are the same dish.
const ALIAS = {
  rasagola: 'rasgulla', roshogolla: 'rasgulla', rosogolla: 'rasgulla',
  jilapi: 'jalebi', jaleba: 'jalebi', qulfi: 'kulfi', laddoo: 'laddu', halva: 'halwa',
  shandesh: 'sandesh', shondesh: 'sandesh', faluda: 'falooda', kulfifalooda: 'falooda',
  pohe: 'poha', flattenedricepohe: 'poha', poharice: 'poha', upmaa: 'upma', poori: 'puri',
  dumaaloo: 'dumaloo', daal: 'dal', papadum: 'papad', papadam: 'papad', parotta: 'porotta',
  bhatura: 'bhatoora', naankhatai: 'nankhatai', chakri: 'chakli', ghever: 'ghevar',
  obbattu: 'puranpoli', bobbatlu: 'puranpoli', pooranpoli: 'puranpoli',
  bajriroti: 'bajrekiroti', bajrinorotlo: 'bajrekiroti', bajrayki: 'bajrekiroti', bajrayki_roti: 'bajrekiroti',
  rumaliroti: 'romaliroti', mandarotirumaliroti: 'romaliroti', gajarkahalwa: 'gajarhalwa', gajarhalwo: 'gajarhalwa',
  sohanhalvah: 'sohanhalwa', soanpapdi: 'sohanpapdi', mishtidoi: 'mishtidoi', rasmalai: 'rasmalai',
  panipuri: 'panipuri', chhenapoda: 'chhenapoda', chhenagaja: 'chhenagaja', malapua: 'malpua',
  mutton: 'muttoncurry', chappati: 'chapati', mughlaiparatha: 'mughlaiparatha',
  gulabjaman: 'gulabjamun', puribhaji: 'puribhaji', sheerkhurma: 'sheerkhurma', kheersagar: 'kheersagar',
  murgpulao: 'murghpulao', thalipeeth: 'thalipeeth', khichri: 'khichdi', adhirasam: 'adhirasam',
  chaaingredient: 'chai', sevai: 'sevai', sakkaraipongal: 'sakkarapongal', kesaribat: 'kesari', kesari: 'kesari',
};

const strip = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '');
function keyOf(name) {
  let n = strip(name).toLowerCase();
  n = n.replace(/\(.*?\)/g, ' ').split(/\s\/\s|,/)[0];
  n = n.replace(/[^a-z0-9]/g, '');
  return ALIAS[n] || n;
}
function displayOf(name) {
  let n = name.replace(/\s*\(.*?\)\s*/g, ' ').trim().split(/\s\/\s/)[0].split(',')[0].trim();
  return n.charAt(0).toUpperCase() + n.slice(1);
}
function akaOf(name) {
  const out = [];
  const paren = [...name.matchAll(/\((.*?)\)/g)].map((m) => m[1]);
  paren.forEach((p) => p.split(/,|\//).forEach((x) => out.push(x.trim())));
  const base = name.replace(/\s*\(.*?\)\s*/g, ' ').trim();
  base.split(/\s\/\s|,/).slice(1).forEach((x) => out.push(x.trim()));
  return out.filter(Boolean);
}

// Dishes the India beverages page marks alcoholic.
const ALCOHOLIC = new Set(['feni', 'handia', 'desidaru', 'bangla', 'apo', 'arrack', 'chhaangtongba', 'cholai', 'chuak', 'gudamaba', 'hariya', 'kaidum',
  'kallu', 'kodokojaanr', 'laopanihaanj', 'rohi', 'lugdi', 'mahua', 'manri', 'sekmai', 'sonti', 'sulai', 'sundakanji', 'sura']);

// Display-name overrides where the lists use an unusual spelling for a well-known dish.
const DISPLAY = { gajarhalwa: 'Gajar ka halwa', puranpoli: 'Puran poli', halwa: 'Halwa', porotta: 'Parotta', poha: 'Poha', sandesh: 'Sandesh' };
// Region values that describe nothing geographic.
const NOT_REGION = new Set(['Nepal-wide', 'Islamic-influenced']);
// Generic dishes that exist in both veg and non-veg forms; the lists' single flag would be misleading.
const DIET_UNKNOWN = new Set(['biryani']);

const dishes = new Map();
const sourceCounts = {};
for (const src of SOURCES) {
  const lines = fs.readFileSync(path.join(RAW, src.file), 'utf8').split('\n').filter(Boolean);
  sourceCounts[src.id] = 0;
  for (const line of lines) {
    const [name, cat, region, diet] = line.split('|');
    const key = keyOf(name);
    if (!key || EXCLUDE.has(key)) continue;
    sourceCounts[src.id]++;
    let d = dishes.get(key);
    if (!d) {
      d = { key, name: displayOf(name), aka: new Set(), cat: cat || 'main', catPriority: src.priority, diet: new Set(), alcoholic: false,
        countries: new Set(), regions: new Set(), sources: new Map() };
      dishes.set(key, d);
    }
    if (src.priority > d.catPriority || (src.priority === d.catPriority && !d.cat)) { d.cat = cat; d.catPriority = src.priority; d.name = displayOf(name); }
    akaOf(name).forEach((a) => a.toLowerCase() !== d.name.toLowerCase() && d.aka.add(a));
    if (displayOf(name).toLowerCase() !== d.name.toLowerCase()) d.aka.add(displayOf(name));
    d.countries.add(src.country);
    if (region) region.split(/,\s*/).filter((r) => r && !NOT_REGION.has(r)).forEach((r) => d.regions.add(r));
    if (diet === 'v' || diet === 'n') d.diet.add(diet);
    if (src.alcoholFlags && ALCOHOLIC.has(key)) d.alcoholic = true;
    if (!d.sources.has(src.id)) d.sources.set(src.id, name);
  }
}

dishes.forEach((d) => { if (DISPLAY[d.key]) d.name = DISPLAY[d.key]; });
const out = [...dishes.values()].map((d, i) => ({
  id: i + 1,
  slug: d.key,
  name: d.name,
  aka: [...d.aka].slice(0, 6),
  category: d.cat,
  diet: DIET_UNKNOWN.has(d.key) || (d.diet.has('n') && d.diet.has('v')) ? 'unknown' : d.diet.has('n') ? 'non-veg' : d.diet.has('v') ? 'veg' : 'unknown',
  alcoholic: d.alcoholic,
  countries: [...d.countries].sort(),
  regions: [...d.regions].sort(),
  sources: [...d.sources].map(([id, listedAs]) => ({ source: id, listedAs })),
})).sort((a, b) => a.name.localeCompare(b.name));
out.forEach((d, i) => (d.id = i + 1));

const sources = SOURCES.map((s) => ({
  id: s.id,
  title: s.title,
  url: `https://en.wikipedia.org/wiki/${s.page}`,
  historyUrl: `https://en.wikipedia.org/w/index.php?title=${s.page}&action=history`,
  license: 'CC BY-SA 4.0',
  licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
  country: s.country,
  copyFetched: s.fetched,
  entriesRead: sourceCounts[s.id],
}));

fs.writeFileSync(path.join(ROOT, 'data', 'dishes.seed.json'), JSON.stringify(out, null, 1));
fs.writeFileSync(path.join(ROOT, 'data', 'sources.json'), JSON.stringify(sources, null, 2));

const byCat = {};
out.forEach((d) => (byCat[d.category] = (byCat[d.category] || 0) + 1));
const byCountry = {};
out.forEach((d) => d.countries.forEach((c) => (byCountry[c] = (byCountry[c] || 0) + 1)));
console.log(`dishes: ${out.length}`);
console.log('by category:', byCat);
console.log('by country:', byCountry);
console.log('multi-source dishes:', out.filter((d) => d.sources.length > 1).length);
