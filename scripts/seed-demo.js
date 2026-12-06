#!/usr/bin/env node
// Writes data/demo.db with SIMULATED users (all named demo_*) so the insight screens have something to show.
// The real database (data/food.db) is never touched by this script. Votes here are random, not real opinions.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createApp } = require('../server/app');

const out = path.join(__dirname, '..', 'data', 'demo.db');
for (const ext of ['', '-wal', '-shm']) fs.rmSync(out + ext, { force: true });
const { server, db, close } = createApp({ dbPath: out });

// Each origin gets a pool of dishes its simulated residents tend to pick (by dish name in the seed).
const pools = {
  Kerala: [['Appam', 'Palappam', 'Puttu', 'Parotta', 'Avial', 'Kerala Beef Fry', 'Payasam', 'Idiyappam', 'Olan', 'Theeyal'], 'Kochi'],
  'Tamil Nadu': [['Idli', 'Dosa', 'Pongal', 'Sambar', 'Rasam', 'Vada', 'Chicken 65', 'Adhirasam', 'Kuzhambu', 'Thattai'], 'Chennai'],
  Karnataka: [['Bisi bele bath', 'Dosa', 'Mysore Pak', 'Idli', 'Obbattu'.replace('Obbattu', 'Puran poli'), 'Maddur vada', 'Kosambari', 'Ragi mudhe'], 'Mysuru'],
  Punjab: [['Butter chicken', 'Makki ki roti', 'Lassi', 'Chole bhature', 'Paratha', 'Tandoori Chicken', 'Rajma', 'Pinni'], 'Amritsar'],
  Gujarat: [['Dhokla', 'Thepla', 'Khandvi', 'Undhiyu', 'Khakhra', 'Shrikhand', 'Fafda Jalebi', 'Mohanthal'], 'Ahmedabad'],
  'West Bengal': [['Machher Jhol', 'Mishti doi', 'Rasgulla', 'Sandesh', 'Luchi', 'Jhalmuri', 'Shukto', 'Pantua'], 'Kolkata'],
  Maharashtra: [['Vada pav', 'Pav Bhaji', 'Misal Pav', 'Modak', 'Puran poli', 'Thalipeeth', 'Basundi', 'Poha'], 'Pune'],
  Telangana: [['Hyderabadi biryani', 'Double ka meetha', 'Dosa', 'Pesarattu', 'Lukhmi', 'Idli'], 'Hyderabad'],
};
const sweet = new Set(['Mysore Pak', 'Payasam', 'Pinni', 'Shrikhand', 'Mohanthal', 'Mishti doi', 'Rasgulla', 'Sandesh', 'Pantua', 'Modak', 'Basundi', 'Puran poli', 'Double ka meetha', 'Adhirasam', 'Lassi']);

let seedN = 7;
const rnd = () => { seedN = (seedN * 1664525 + 1013904223) % 4294967296; return seedN / 4294967296; };
const pick = (a) => a[Math.floor(rnd() * a.length)];

const dishId = (name) => db.prepare('SELECT id FROM dishes WHERE LOWER(name)=LOWER(?)').get(name)?.id;
const workCities = [['Bangalore', 'Karnataka'], ['Bangalore', 'Karnataka'], ['Bangalore', 'Karnataka'], ['Mumbai', 'Maharashtra'], ['Delhi', 'Delhi'], ['Hyderabad', 'Telangana'], ['Pune', 'Maharashtra']];

server.listen(0, async () => {
  const base = `http://localhost:${server.address().port}`;
  const post = async (url, body, cookie) => {
    const r = await fetch(base + url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body) });
    return { json: await r.json(), cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
  };
  let n = 0;
  for (const [state, [dishes, city]] of Object.entries(pools)) {
    for (let i = 0; i < 9; i++) {
      const [wc, ws] = pick(workCities);
      const likesSweet = rnd() < 0.4;
      const r = await post('/api/register', {
        username: `demo_${state.toLowerCase().replace(/\W/g, '')}_${i + 1}`, password: 'demo-password-123',
        from: { city, state, country: 'India' }, stayed: [{ city: wc, state: ws, country: 'India' }],
        spice: 1 + Math.floor(rnd() * 5), diet: rnd() < 0.5 ? 'vegetarian' : 'non-vegetarian',
        tastes: likesSweet ? ['sweet', 'spicy'] : ['spicy', 'savory'],
      });
      if (!r.json.id) throw new Error(JSON.stringify(r.json));
      n++;
      const places = r.json.stayed;
      for (let k = 0; k < 5; k++) {
        let name = pick(dishes);
        if (likesSweet && rnd() < 0.5) name = pick(dishes.filter((d) => sweet.has(d)).concat(dishes));
        const id = dishId(name);
        if (!id) continue;
        await post('/api/votes', { dishId: id, placeId: pick(places).id }, r.cookie);
      }
    }
  }
  const c = db.prepare('SELECT (SELECT COUNT(*) FROM users) u, (SELECT COUNT(*) FROM votes) v').get();
  console.log(`demo.db written: ${c.u} simulated users, ${c.v} simulated votes (all random; usernames start with demo_, password demo-password-123)`);
  close();
});
