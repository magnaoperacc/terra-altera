import { readFile } from 'node:fs/promises';
import { asOfYear } from '../history/schema.mjs';

// Synthetic input only: null QIDs deliberately avoid claiming real identities.
export async function normalize({ year, workdir }) {
  void workdir; // This read-only fixture adapter needs no cache.
  const date = asOfYear(year);
  if (![1900, 1914, 1920].includes(year)) throw new Error(`Toy fixture has no snapshot for ${date}`);
  return JSON.parse(await readFile(new URL(`../../data/fixtures/toy/${date}.json`, import.meta.url), 'utf8'));
}
