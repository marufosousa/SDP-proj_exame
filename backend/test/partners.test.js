import test from 'node:test';
import assert from 'node:assert/strict';
import { PARTNER_BANKS } from '../src/partners.js';

const expected = { MZ: 'AFRICA', ZA: 'AFRICA', PT: 'EUROPE', GB: 'EUROPE', DE: 'EUROPE', FR: 'EUROPE', US: 'AMERICA' };
test('dois bancos por país, sete países e três regiões', () => {
 assert.equal(PARTNER_BANKS.length, 14);
 assert.deepEqual([...new Set(PARTNER_BANKS.map(b => b.country))].sort(), Object.keys(expected).sort());
 assert.deepEqual([...new Set(PARTNER_BANKS.map(b => b.region))].sort(), ['AFRICA', 'AMERICA', 'EUROPE']);
 for (const [country, region] of Object.entries(expected)) {
  const banks = PARTNER_BANKS.filter(b => b.country === country);
  assert.equal(banks.length, 2, country);
  assert.ok(banks.every(b => b.region === region));
 }
 assert.equal(new Set(PARTNER_BANKS.map(b => b.id)).size, 14);
});
