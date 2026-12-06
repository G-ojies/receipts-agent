// Tests for the code-made labels and derived values the writer is given.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Recorder } from '../lib/receipts.js';
import { validateText } from '../lib/validator.js';
import { gtScoreLabel, poolAgeLabel, concentrationLabel, riskChecks, derivedValues, roundSig } from '../lib/checks.js';

const fx = (n) => JSON.parse(readFileSync(new URL(`./fixtures/${n}`, import.meta.url)));

test('GT score: higher is better', () => {
  assert.equal(gtScoreLabel(89.6)[0], 0);
  assert.match(gtScoreLabel(89.6)[1], /high trust/);
  assert.match(gtScoreLabel(89.6)[1], /higher is better/);
  assert.equal(gtScoreLabel(12)[0], 1);
  assert.match(gtScoreLabel(12)[1], /low trust/);
});

test('pool age: old pools are a maturity signal, new pools a risk', () => {
  assert.equal(poolAgeLabel(992)[0], 0);
  assert.match(poolAgeLabel(992)[1], /positive sign of maturity/);
  assert.equal(poolAgeLabel(2)[0], 2);
  assert.equal(poolAgeLabel(20)[0], 1);
});

test('holder concentration labels', () => {
  assert.equal(concentrationLabel(90)[0], 2);
  assert.equal(concentrationLabel(64.7)[0], 1);
  assert.equal(concentrationLabel(30)[0], 0);
});

test('risk checks on real JUP data carry the meaning, and their figures validate', () => {
  const rec = new Recorder();
  rec.add({ tool: 'onchain_token_info', source: 't', request: {}, status: 'ok', response: fx('jup-info.json'), fields: [
    ['data.attributes.gt_score', 'GT score (0-100)'], ['data.attributes.holders.distribution_percentage.top_10', 'top 10 holders share %'],
  ] });
  const checks = riskChecks(rec.receipts);
  const gt = checks.find((c) => c.id === 'gt_score');
  assert.equal(gt.text, 'GeckoTerminal GT score is 89.6: a high trust score (higher is better).');
  const { figures } = validateText(`${gt.text.replace(/\.$/, '')} [${gt.receipt}].`, (id) => rec.get(id));
  assert.equal(figures[0].status, 'verified');
});

test('derived values are pre-rounded, tagged, and pass the validator as written', () => {
  const rec = new Recorder();
  rec.add({ tool: 'onchain_token', source: 't', request: {}, status: 'ok', response: { liq: 3091691 }, fields: [['liq', 'liquidity USD']] });
  rec.add({ tool: 'compute', source: 'derived', status: 'ok', request: {}, response: { metrics: {
    liquidity_to_mcap_pct: { label: 'DEX liquidity as % of market cap', inputs: [{ receipt: 'R1' }], result: 0.46512345 },
    volume_to_liquidity: { label: '24h DEX volume divided by DEX liquidity', inputs: [{ receipt: 'R1' }], result: 3.6234 },
    top_pool_age_days: { label: 'age of the largest pool in days', inputs: [{ receipt: 'R1' }], result: 992 },
  } }, fields: [
    ['metrics.liquidity_to_mcap_pct.result', 'DEX liquidity as % of market cap'],
    ['metrics.volume_to_liquidity.result', '24h DEX volume divided by DEX liquidity'],
    ['metrics.top_pool_age_days.result', 'age of the largest pool in days'],
  ] });
  const d = derivedValues(rec.receipts);
  assert.deepEqual(d.map((x) => x.cite), ['0.465% [R2]', '3.62x [R2]', '992 days [R2]']);
  for (const x of d) {
    const { figures } = validateText(`Value is ${x.cite}.`, (id) => rec.get(id));
    assert.equal(figures[0].status, 'verified', x.cite);
  }
  assert.equal(roundSig(1234567), '1,230,000');
});

test('derived values carry a meaning word with the right direction', async () => {
  const { derivedMeaning } = await import('../lib/checks.js');
  assert.equal(derivedMeaning('volume_to_liquidity', 0.561), 'normal turnover');
  assert.match(derivedMeaning('volume_to_liquidity', 12), /heavy/);
  assert.equal(derivedMeaning('liquidity_to_mcap_pct', 0.465), 'low relative to market cap');
  assert.match(derivedMeaning('top_pool_age_days', 992), /maturity/);
});
