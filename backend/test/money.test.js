import test from 'node:test';import assert from 'node:assert/strict';import {convert,cents,defaultRates} from '../src/money.js';
test('USD para MZN',()=>assert.equal(convert('10.00','USD','MZN',defaultRates),'635.00'));
test('EUR para GBP',()=>assert.equal(convert('100.00','EUR','GBP',defaultRates),'86.22'));
test('sem alteração de moeda',()=>assert.equal(convert('250.35','MZN','MZN',defaultRates),'250.35'));
test('rejeita quantia negativa ou com precisão inválida',()=>{assert.throws(()=>cents('-1.00'));assert.throws(()=>cents('1.001'));});
test('arredondamento monetário',()=>assert.equal(convert('1.00','MZN','USD',defaultRates),'0.02'));
