// Rule checks and field meanings, done in code so the writer model only phrases
// them. Each check says what a value means (good or bad), not just the value.
// Pure functions over receipts: no I/O.
import { getPath, toNum } from './util.js';

export function lastOk(receipts, tool) {
  return [...receipts].reverse().find((r) => r.tool === tool && r.status === 'ok');
}

// --- labels: value -> [level, meaning]. level 0 = OK, 1 = WATCH, 2 = RISK ------
export function gtScoreLabel(score) {
  if (score >= 70) return [0, 'a high trust score (higher is better)'];
  if (score >= 30) return [0, 'a middling trust score (higher is better)'];
  return [1, 'a low trust score (higher is better)'];
}

export function poolAgeLabel(days) {
  if (days < 7) return [2, 'a very new pool, a risk sign'];
  if (days < 30) return [1, 'a young pool, still unproven'];
  if (days < 365) return [0, 'an established pool'];
  return [0, 'a long-lived pool, a positive sign of maturity'];
}

export function concentrationLabel(pct) {
  if (pct > 80) return [2, 'very concentrated'];
  if (pct > 50) return [1, 'concentrated (these wallets can include exchanges and pools)'];
  return [0, 'fairly spread out'];
}

export function liquidityLabel(usd) {
  if (usd < 50000) return [2, 'thin: a modest sale can move the price a lot'];
  if (usd < 500000) return [1, 'modest'];
  return [0, 'deep'];
}

export function riskChecks(receipts) {
  const checks = [];
  const info = lastOk(receipts, 'onchain_token_info');
  const tok = lastOk(receipts, 'onchain_token');
  const mint = lastOk(receipts, 'mint_account');
  const der = lastOk(receipts, 'compute');
  const v = (r, p) => (r ? getPath(r.response, p) : undefined);
  const A = 'data.attributes';
  const mintInfo = v(mint, 'value.data.parsed.info');
  if (mintInfo) {
    checks.push({ id: 'mint_authority', level: mintInfo.mintAuthority ? 2 : 0, text: mintInfo.mintAuthority ? 'Mint authority is still set on chain: supply can grow.' : 'Mint authority is revoked on chain: supply cannot grow.', receipt: mint.id });
    checks.push({ id: 'freeze_authority', level: mintInfo.freezeAuthority ? 2 : 0, text: mintInfo.freezeAuthority ? 'Freeze authority is set on chain: holders can be frozen.' : 'Freeze authority is revoked on chain: holders cannot be frozen.', receipt: mint.id });
  }
  const hp = v(info, `${A}.is_honeypot`);
  if (hp === 'yes' || hp === true) checks.push({ id: 'honeypot', level: 2, text: 'Flagged as a honeypot by CoinGecko onchain data.', receipt: info.id });
  const top10 = toNum(v(info, `${A}.holders.distribution_percentage.top_10`));
  if (top10 !== null) {
    const [level, meaning] = concentrationLabel(top10);
    checks.push({ id: 'concentration', level, text: `Top 10 holders own ${top10.toFixed(1)}% of supply: ${meaning}.`, receipt: info.id });
  }
  const gt = toNum(v(info, `${A}.gt_score`));
  if (gt !== null) {
    const [level, meaning] = gtScoreLabel(gt);
    checks.push({ id: 'gt_score', level, text: `GeckoTerminal GT score is ${gt.toFixed(1)}: ${meaning}.`, receipt: info.id });
  }
  const liq = toNum(v(tok, `${A}.total_reserve_in_usd`));
  if (liq !== null) {
    const [level, meaning] = liquidityLabel(liq);
    checks.push({ id: 'liquidity', level, text: `DEX liquidity is $${Math.round(liq).toLocaleString('en-US')}: ${meaning}.`, receipt: tok.id });
  }
  const age = toNum(v(der, 'metrics.top_pool_age_days.result'));
  if (age !== null) {
    const [level, meaning] = poolAgeLabel(age);
    checks.push({ id: 'pool_age', level, text: `Largest pool is ${age} days old: ${meaning}.`, receipt: der.id });
  }
  return checks;
}

export const verdictFromChecks = (checks) => {
  const lvl = Math.max(0, ...checks.map((c) => c.level));
  return lvl === 2 ? 'high risk' : lvl === 1 ? 'caution' : 'no red flags found';
};

// --- derived values the writer may cite, already rounded, with their tag -------
const UNIT = {
  liquidity_to_mcap_pct: '%', mcap_to_fdv_pct: '%', window_price_change_pct: '%', drawdown_from_window_high_pct: '%',
  volume_to_liquidity: 'x', top_pool_age_days: ' days', top_pool_buy_sell_ratio_24h: ' buys per sell',
};

export function roundSig(n) {
  if (Number.isInteger(n) && Math.abs(n) < 1000) return String(n);
  const r = Number(n.toPrecision(3));
  return Math.abs(r) >= 1000 ? Math.round(r).toLocaleString('en-US') : String(r);
}

// Meaning words for derived values, so the writer does not guess the direction.
export function derivedMeaning(key, v) {
  if (key === 'volume_to_liquidity') return v < 0.5 ? 'light trading' : v <= 3 ? 'normal turnover' : 'heavy turnover, often speculative';
  if (key === 'liquidity_to_mcap_pct') return v < 1 ? 'low relative to market cap' : v <= 5 ? 'moderate relative to market cap' : 'high relative to market cap';
  if (key === 'mcap_to_fdv_pct') return v < 50 ? 'much of the supply is not circulating yet' : v < 95 ? 'some supply is not circulating yet' : 'nearly all supply is circulating';
  if (key === 'top_pool_buy_sell_ratio_24h') return v > 1.5 ? 'more buys than sells' : v < 0.67 ? 'more sells than buys' : 'buys and sells roughly balanced';
  if (key === 'top_pool_age_days') return poolAgeLabel(v)[1];
  if (key === 'window_price_change_pct') return v < 0 ? 'a fall over the window' : 'a rise over the window';
  if (key === 'drawdown_from_window_high_pct') return v < 0 ? 'below the window high' : 'at the window high';
  return null;
}

export function derivedValues(receipts) {
  const der = lastOk(receipts, 'compute');
  const metrics = der?.response?.metrics;
  if (!metrics) return [];
  return Object.entries(metrics).map(([key, m]) => ({
    key, label: m.label, receipt: der.id,
    cite: `${roundSig(m.result)}${UNIT[key] || ''} [${der.id}]`,
    meaning: derivedMeaning(key, m.result),
    inputs: [...new Set(m.inputs.map((i) => i.receipt))],
  }));
}

export const derivedForPrompt = (receipts) =>
  derivedValues(receipts).map((d) => `- ${d.label}: ${d.cite}${d.meaning ? `, meaning: ${d.meaning}` : ''} (worked out in code from ${d.inputs.join(', ')})`).join('\n');

// --- what the fields mean, for the writer --------------------------------------
export const GLOSSARY = `Field meanings (use these; do not reverse them):
- GT score: GeckoTerminal's trust and quality score, 0 to 100. Higher is better. It is not a risk rating, so a high GT score is a good sign.
- Top 10 holders share %: share of supply in the 10 largest wallets. Higher means more concentrated, which is a risk. Those wallets can include exchanges and liquidity pools.
- Liquidity (USD): money in DEX pools. Deeper liquidity means a sale moves the price less. Under about $50K is thin.
- Pool age / created at: an older pool is a positive sign of maturity and survival, never a weakness. A pool only days old is a risk.
- Mint authority present: the supply can still be increased. Revoked (none) is the safe state.
- Freeze authority present: token accounts can be frozen. Revoked (none) is the safe state.
- Liquidity as % of market cap: a low value means a large sale could move the price a lot. Large tokens also trade on centralized exchanges, so a low DEX share is common for them.
- Volume divided by liquidity: how many times the pool liquidity traded in 24h. Very high turnover can mean speculative trading.
- Market cap as % of FDV: below 100% means more tokens can still enter circulation.
- Honeypot flag: yes means buyers may be unable to sell.
The code checks label each value OK, WATCH or RISK and give it a meaning word (for example "deep", "fairly spread out", "a long-lived pool"). Use those words and do not upgrade or downgrade them: never call liquidity thin when the check says deep, never call a spread-out holder base concentrated, never call an old pool a weakness. Liquidity relative to market cap is a separate point: say it is low relative to market cap, not that liquidity is thin.`;
