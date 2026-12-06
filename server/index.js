'use strict';
const path = require('node:path');
const { createApp } = require('./app');

const port = Number(process.env.PORT) || 3000;
const dbPath = process.env.FOOD_DB || path.join(__dirname, '..', 'data', 'food.db');
const { server } = createApp({ dbPath, secureCookie: process.env.COOKIE_SECURE === '1' });
server.listen(port, () => console.log(`food-db listening on http://localhost:${port}  (db: ${dbPath})`));
