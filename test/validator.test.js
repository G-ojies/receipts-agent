// Tests for the grounding validator. Fixtures are real CoinGecko onchain responses
// for JUP saved on 2026-12-05 (tests only; the product never reads fixtures).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Recorder } from '../lib/receipts.js';
import { validateMemo, validateText } from '../lib/validator.js';

const fx = (n) => JSON.parse(readFileSync(new URL(`./fixtures/${n}`, import.meta.url)));
const A = 'data.attributes';

function receipts() {
  const rec = new Recorder();
  rec.add({ tool: 'onchain_token', source: 't', request: {}, status: 'ok', response: fx('jup-token.json'), fields: [
    [`${A}.price_usd`, 'price USD'], [`${A}.fdv_usd`, 'fdv USD'], [`${A}.market_cap_usd`, 'mcap USD'],
    [`${A}.total_reserve_in_usd`, 'liquidity USD'], [`${A}.volume_usd.h24`, 'vol 24h USD'],
  ] }); // R1
  rec.add({ tool: 'onchain_token_info', source: 't', request: {}, status: 'ok', response: fx('jup-info.json'), fields: [
    [`${A}.holders.count`, 'holders'], [`${A}.holders.distribution_percentage.top_10`, 'top 10 %'],
    [`${A}.gt_score`, 'gt score'], [`${A}.mint_authority`, 'mint authority'],
  ] }); // R2
  rec.add({ tool: 'top_pools', source: 't', request: {}, status: 'ok', response: fx('jup-pools.json'), fields: [
    ['data[0].attributes.reserve_in_usd', 'pool 1 liquidity USD'], ['data[0].attributes.pool_created_at', 'pool 1 created'],
    ['data[0].attributes.price_change_percentage.h24', 'pool 1 change 24h %'],
  ] }); // R3
  rec.add({ tool: 'compute', source: 'derived', request: {}, status: 'ok', response: { ratio: 0.4838 }, fields: [['ratio', 'mcap to fdv']] }); // R4
  rec.add({ tool: 'top_holders', source: 'coingecko', request: {}, status: 'unavailable', response: null }); // R5
  return rec.receipts;
}

const byIdOf = (rs) => (id) => rs.find((r) => r.id === id);

test('verified figures: rounding, units, commas, percent, dates', () => {
  const rs = receipts();
  const out = validateMemo({
    verdict: 'caution',
    headline: 'JUP trades at $0.183 [R1] with a $609M market cap [R1].',
    findings: [
      'Total DEX liquidity is $3.09M [R1] against $11.2M of 24h volume [R1].',
      'There are 825,095 holders [R2]; the top 10 hold 64.7% [R2] of supply.',
      'The main pool dates from 2024-03-19 [R3] and moved -17.16% in 24h [R3].',
      'Market cap is 48% of FDV [R4].',
      'FDV is about $1.26 billion [R1].',
    ],
  }, rs);
  assert.equal(out.stats.removed, 0, JSON.stringify(out.stats.removed_list));
  assert.equal(out.stats.verified, 10);
  const fig = out.memo.findings[0].segments.find((s) => s.t === 'fig');
  assert.equal(fig.receipt, 'R1');
  assert.equal(fig.path, 'data.attributes.total_reserve_in_usd');
});

test('an invented number is removed', () => {
  const rs = receipts();
  const out = validateMemo({ verdict: 'caution', headline: 'x', findings: ['Holders grew 312% this week [R2].'] }, rs);
  assert.equal(out.stats.removed, 1);
  assert.equal(out.memo.findings.length, 0); // its only sentence is dropped
  assert.equal(out.memo.dropped[0].text, 'Holders grew 312% this week [R2].');
  assert.match(out.stats.removed_list[0].reason, /not found in R2/);
});

test('a slightly wrong number is removed (tolerance is only rounding)', () => {
  const rs = receipts();
  // Real liquidity is $3,091,691; $3.2M is outside rounding of the stated precision.
  const { figures } = validateText('Liquidity is $3.2M [R1].', byIdOf(rs));
  assert.equal(figures[0].status, 'removed');
  const ok = validateText('Liquidity is $3.1M [R1].', byIdOf(rs));
  assert.equal(ok.figures[0].status, 'verified');
});

test('a real number cited to the wrong receipt is removed', () => {
  const rs = receipts();
  const { figures } = validateText('Liquidity is $3.09M [R2].', byIdOf(rs));
  assert.equal(figures[0].status, 'removed');
});

test('uncited figures and citations of unknown receipts are removed', () => {
  const rs = receipts();
  const a = validateText('Liquidity is $3.09M.', byIdOf(rs));
  assert.equal(a.figures[0].reason, 'no citation');
  const b = validateText('Liquidity is $3.09M [R9].', byIdOf(rs));
  assert.match(b.figures[0].reason, /R9, which was never fetched/);
  const c = validateText('The top holder owns 31% [R5].', byIdOf(rs));
  assert.equal(c.figures[0].status, 'removed');
});

test('a citation does not cross a sentence boundary forward', () => {
  const rs = receipts();
  const { figures } = validateText('Volume was $11.2M. Liquidity is $3.09M [R1].', byIdOf(rs));
  assert.equal(figures[0].status, 'removed');
  assert.equal(figures[1].status, 'verified');
});

test('labels, windows, tickers and addresses are not treated as figures', () => {
  const rs = receipts();
  const { figures } = validateText(
    'Over 24h and 7d, the top 10 and holders 11-20 matter; mint JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN uses Token-2022 like AI16Z.',
    byIdOf(rs),
  );
  assert.equal(figures.length, 0, JSON.stringify(figures));
});

test('a tampered excerpt does not help: values are re-read from the raw response', () => {
  const rs = receipts();
  rs[0].excerpt[3].value = '9999999'; // pretend liquidity was $10M
  const { figures } = validateText('Liquidity is $10M [R1].', byIdOf(rs));
  assert.equal(figures[0].status, 'removed');
});

test('adjacent citation tags combine, and spelled-out windows are not figures', () => {
  const rs = receipts();
  const a = validateText('Liquidity of $3.09M is 48% of FDV [R1][R4].', byIdOf(rs));
  assert.deepEqual(a.figures.map((f) => f.status), ['verified', 'verified']);
  const b = validateText('Price moved -17.16% in the last 24 h and over the past 30 days [R3].', byIdOf(rs));
  assert.equal(b.figures.length, 1);
  assert.equal(b.figures[0].status, 'verified');
});

test('a percentage field is not silently rescaled by 100', () => {
  const rec = new Recorder();
  rec.add({ tool: 'compute', source: 'derived', request: {}, status: 'ok', response: { m: { r: 0.507 } }, fields: [['m.r', 'liquidity as % of market cap']] });
  const bad = validateText('Liquidity is 50.7% of market cap [R1].', byIdOf(rec.receipts));
  assert.equal(bad.figures[0].status, 'removed');
  const good = validateText('Liquidity is 0.51% of market cap [R1].', byIdOf(rec.receipts));
  assert.equal(good.figures[0].status, 'verified');
});

test('a figure quoted verbatim from response text is accepted, a near miss is not', () => {
  const rec = new Recorder();
  rec.add({ tool: 'coin_insights', source: 'c', request: {}, status: 'ok', response: [{ title: 'Bonk (BONK) Sees 7.32% Gain in Meme Sector' }], fields: [['[0].title', 'insight 1 title']] });
  assert.equal(validateText('An insight reports a 7.32% gain [R1].', byIdOf(rec.receipts)).figures[0].status, 'verified');
  assert.equal(validateText('An insight reports a 7.3% gain [R1].', byIdOf(rec.receipts)).figures[0].status, 'removed');
});

test('unit check: a percent field needs a %, a dollar figure needs a USD field', () => {
  const rec = new Recorder();
  rec.add({ tool: 'compute', source: 'derived', request: {}, status: 'ok', response: { m: 0.496, n: 825095 }, fields: [['m', 'liquidity as % of market cap'], ['n', 'holder count']] });
  const by = byIdOf(rec.receipts);
  assert.equal(validateText('Liquidity is 0.496 of market cap [R1].', by).figures[0].status, 'removed');
  assert.equal(validateText('Liquidity is 0.5% of market cap [R1].', by).figures[0].status, 'verified');
  assert.equal(validateText('It has $825,095 of holders [R1].', by).figures[0].status, 'removed');
  assert.equal(validateText('It has 825,095 holders [R1].', by).figures[0].status, 'verified');
});

test('unicode hyphens: 24-hour window with a non-breaking hyphen, en dash as minus', () => {
  const rs = receipts();
  const { figures } = validateText('The 24\u2011hour move was \u201317.16% [R3].', byIdOf(rs));
  assert.equal(figures.length, 1);
  assert.equal(figures[0].status, 'verified');
});

test('a sentence with a removed figure is dropped whole, the rest of the finding stays', () => {
  const rs = receipts();
  const out = validateMemo({ verdict: 'caution', headline: 'JUP trades at $0.183 [R1].', findings: [
    'Liquidity is $3.09M [R1], which is only 0.465 of market cap [R1]. There are 825,095 holders [R2].',
    'Total DEX liquidity is $3.09M [R1].',
  ] }, rs);
  assert.equal(out.stats.removed, 1);
  assert.equal(out.stats.dropped_sentences, 1);
  assert.equal(out.memo.findings.length, 2);
  assert.equal(out.memo.findings[0].text, 'There are 825,095 holders [R2].');
  assert.equal(out.memo.findings[0].i, 0);
  assert.equal(out.memo.findings[0].flagged, true);
  assert.doesNotMatch(out.memo.findings[0].text, /removed|0\.465/);
  assert.match(out.memo.dropped[0].text, /0\.465 of market cap/);
  assert.equal(out.memo.dropped[0].removed[0].text, '0.465');
  assert.equal(out.memo.findings[1].text, 'Total DEX liquidity is $3.09M [R1].');
  assert.equal(out.memo.findings[1].flagged, false);
});

test('a headline with a removed figure comes back empty so the agent can replace it', () => {
  const rs = receipts();
  const out = validateMemo({ verdict: 'caution', headline: 'JUP is down 99% [R1].', findings: [] }, rs);
  assert.equal(out.memo.headline.segments.length, 0);
  assert.equal(out.memo.headline.flagged, true);
});

test('scale wording like "out of 100" is not a figure', () => {
  const rs = receipts();
  const { figures } = validateText('The GT score is 89.6 out of 100 [R2].', byIdOf(rs));
  assert.equal(figures.length, 1);
  assert.equal(figures[0].status, 'verified');
});
