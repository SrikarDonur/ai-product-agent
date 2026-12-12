import { readFileSync } from 'node:fs';

// Loaded once from config.json. Functions accept a config argument so tests can pass their own.
export const config = Object.freeze(JSON.parse(readFileSync(new URL('../config.json', import.meta.url), 'utf8')));
