// Tools the agent can call. Each call records a receipt and returns a short
// "handle" for the planner (ids, addresses, names; not the full data).
import { coins, onchain, hasProKey } from './coingecko.js';
import { walletBalances, mainnetRpc, WSOL_MINT } from './solana.js';
import { getPath, toNum, isSolAddress } from './util.js';

const src = (url) => (url.includes('geckoterminal') ? 'geckoterminal (CoinGecko onchain)' : 'coingecko');
const ok = (s) => (s === 200 ? 'ok' : `http ${s}`);

function record(rec, tool, r, fields, note) {
  return rec.add({
    tool, source: src(r.url), request: { method: 'GET', url: r.url }, status: ok(r.status),
    fetched_at: r.fetched_at, cached: r.cached, response: r.json, fields, note,
  });
}

let categoryList = null;

export const TOOL_SPECS = [
  {
    name: 'search_coins',
    description: 'Search CoinGecko by ticker or name. Returns candidate coin ids with market cap rank.',
    parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
  },
  {
    name: 'coin_data',
    description: 'CoinGecko coin data by coin id: price, market cap, FDV, volume, price changes, ATH, supply, categories, Solana address.',
    parameters: { type: 'object', properties: { coin_id: { type: 'string' } }, required: ['coin_id'] },
  },
  {
    name: 'onchain_token',
    description: 'Onchain market data for a Solana token address: price, FDV, market cap, total liquidity, 24h volume, coingecko id.',
    parameters: { type: 'object', properties: { address: { type: 'string' } }, required: ['address'] },
  },
  {
    name: 'onchain_token_info',
    description: 'Onchain token info: holder count, holder distribution (top 10 etc), mint and freeze authority, honeypot flag, GT score, developer holding.',
    parameters: { type: 'object', properties: { address: { type: 'string' } }, required: ['address'] },
  },
  {
    name: 'top_pools',
    description: 'Top DEX pools for a Solana token address: liquidity, 24h volume, pool creation date, 24h buys and sells.',
    parameters: { type: 'object', properties: { address: { type: 'string' } }, required: ['address'] },
  },
  {
    name: 'pool_ohlcv',
    description: 'Daily OHLCV candles (last 30 days) for one pool address, from top_pools.',
    parameters: { type: 'object', properties: { pool_address: { type: 'string' } }, required: ['pool_address'] },
  },
  {
    name: 'top_holders',
    description: 'Top holder wallets of a Solana token with their share of supply. Needs the CoinGecko pro plan; returns unavailable otherwise.',
    parameters: { type: 'object', properties: { address: { type: 'string' } }, required: ['address'] },
  },
  {
    name: 'category_peers',
    description: 'Largest coins in a CoinGecko category, to compare the token with peers. Pass one category name from coin_data.',
    parameters: { type: 'object', properties: { category: { type: 'string' } }, required: ['category'] },
  },
  {
    name: 'coin_insights',
    description: 'Latest CoinGecko AI coin insights for a coin id. Needs the CoinGecko pro plan; returns unavailable otherwise.',
    parameters: { type: 'object', properties: { coin_id: { type: 'string' } }, required: ['coin_id'] },
  },
  {
    name: 'wallet_holdings',
    description: 'SPL token and SOL balances of a Solana wallet (mainnet RPC), priced with CoinGecko onchain prices.',
    parameters: { type: 'object', properties: { wallet: { type: 'string' } }, required: ['wallet'] },
  },
];

export const TOOLS = {
  async search_coins(rec, { query }) {
    const r = await coins('/search', { query });
    const list = (r.json?.coins || []).slice(0, 5);
    const fields = list.flatMap((_, i) => [
      [`coins[${i}].id`, `candidate ${i + 1} id`],
      [`coins[${i}].symbol`, `candidate ${i + 1} symbol`],
      [`coins[${i}].market_cap_rank`, `candidate ${i + 1} market cap rank`],
    ]);
    const rc = record(rec, 'search_coins', r, fields);
    return { receipt: rc.id, candidates: list.map((c) => ({ id: c.id, symbol: c.symbol, name: c.name, rank: c.market_cap_rank })) };
  },

  async coin_data(rec, { coin_id }) {
    const r = await coins(`/coins/${encodeURIComponent(coin_id)}`, {
      localization: false, tickers: false, community_data: false, developer_data: false, sparkline: false,
    });
    const m = 'market_data';
    const rc = record(rec, 'coin_data', r, [
      ['name', 'name'], ['symbol', 'symbol'], ['market_cap_rank', 'market cap rank'],
      [`${m}.current_price.usd`, 'price USD'],
      [`${m}.market_cap.usd`, 'market cap USD'],
      [`${m}.fully_diluted_valuation.usd`, 'fully diluted valuation USD'],
      [`${m}.total_volume.usd`, '24h volume USD (all markets)'],
      [`${m}.price_change_percentage_24h`, 'price change 24h %'],
      [`${m}.price_change_percentage_7d`, 'price change 7d %'],
      [`${m}.price_change_percentage_30d`, 'price change 30d %'],
      [`${m}.price_change_percentage_1y`, 'price change 1y %'],
      [`${m}.ath.usd`, 'all-time high USD'],
      [`${m}.ath_change_percentage.usd`, 'change from all-time high %'],
      [`${m}.ath_date.usd`, 'all-time high date'],
      [`${m}.circulating_supply`, 'circulating supply'],
      [`${m}.total_supply`, 'total supply'],
      [`${m}.max_supply`, 'max supply'],
      ['platforms.solana', 'Solana mint address'],
    ], r.status === 200 ? `categories: ${(r.json.categories || []).slice(0, 8).join(', ')}` : null);
    return {
      receipt: rc.id, ok: r.status === 200,
      solana_address: r.json?.platforms?.solana || null,
      categories: (r.json?.categories || []).slice(0, 8),
    };
  },

  async onchain_token(rec, { address }) {
    if (!isSolAddress(address)) return { error: 'not a Solana address' };
    const r = await onchain(`/networks/solana/tokens/${address}`);
    const a = 'data.attributes';
    const rc = record(rec, 'onchain_token', r, [
      [`${a}.name`, 'name'], [`${a}.symbol`, 'symbol'],
      [`${a}.price_usd`, 'price USD'],
      [`${a}.market_cap_usd`, 'market cap USD'],
      [`${a}.fdv_usd`, 'FDV USD'],
      [`${a}.total_reserve_in_usd`, 'total DEX liquidity USD'],
      [`${a}.volume_usd.h24`, '24h DEX volume USD'],
      [`${a}.normalized_total_supply`, 'total supply'],
    ]);
    return {
      receipt: rc.id, ok: r.status === 200,
      name: getPath(r.json, `${a}.name`), symbol: getPath(r.json, `${a}.symbol`),
      coingecko_coin_id: getPath(r.json, `${a}.coingecko_coin_id`) || null,
    };
  },

  async onchain_token_info(rec, { address }) {
    if (!isSolAddress(address)) return { error: 'not a Solana address' };
    const r = await onchain(`/networks/solana/tokens/${address}/info`);
    const a = 'data.attributes';
    const rc = record(rec, 'onchain_token_info', r, [
      [`${a}.symbol`, 'token symbol'], [`${a}.address`, 'token mint'],
      [`${a}.holders.count`, 'holder count'],
      [`${a}.holders.distribution_percentage.top_10`, 'top 10 holders share %'],
      [`${a}.holders.distribution_percentage.11_20`, 'holders 11-20 share %'],
      [`${a}.holders.distribution_percentage.21_40`, 'holders 21-40 share %'],
      [`${a}.holders.distribution_percentage.rest`, 'all other holders share %'],
      [`${a}.mint_authority`, 'mint authority present'],
      [`${a}.freeze_authority`, 'freeze authority present'],
      [`${a}.is_honeypot`, 'honeypot flag'],
      [`${a}.gt_score`, 'GT score (0-100)'],
      [`${a}.gt_verified`, 'GT verified'],
      [`${a}.developer_holding_percentage`, 'developer holding %'],
      [`${a}.launchpad_details.graduation_percentage`, 'launchpad graduation %'],
      [`${a}.launchpad_details.completed`, 'launchpad graduated'],
    ]);
    return { receipt: rc.id, ok: r.status === 200, categories: getPath(r.json, `${a}.gt_category_ids`) || [] };
  },

  async top_pools(rec, { address }) {
    if (!isSolAddress(address)) return { error: 'not a Solana address' };
    const r = await onchain(`/networks/solana/tokens/${address}/pools`, { page: 1 });
    const pools = (r.json?.data || []).slice(0, 3);
    const fields = [['data.length', 'pools returned on page 1']];
    pools.forEach((_, i) => {
      const p = `data[${i}]`;
      fields.push(
        [`${p}.attributes.name`, `pool ${i + 1} name`],
        [`${p}.relationships.dex.data.id`, `pool ${i + 1} dex`],
        [`${p}.attributes.reserve_in_usd`, `pool ${i + 1} liquidity USD`],
        [`${p}.attributes.volume_usd.h24`, `pool ${i + 1} 24h volume USD`],
        [`${p}.attributes.pool_created_at`, `pool ${i + 1} created at`],
        [`${p}.attributes.price_change_percentage.h24`, `pool ${i + 1} price change 24h %`],
        [`${p}.attributes.transactions.h24.buys`, `pool ${i + 1} buys 24h`],
        [`${p}.attributes.transactions.h24.sells`, `pool ${i + 1} sells 24h`],
      );
    });
    const rc = record(rec, 'top_pools', r, fields);
    return {
      receipt: rc.id, ok: r.status === 200,
      pools: pools.map((p) => ({ address: p.attributes.address, name: p.attributes.name })),
    };
  },

  async pool_ohlcv(rec, { pool_address }) {
    if (!isSolAddress(pool_address)) return { error: 'not a Solana address' };
    const r = await onchain(`/networks/solana/pools/${pool_address}/ohlcv/day`, { limit: 30, currency: 'usd' });
    const list = getPath(r.json, 'data.attributes.ohlcv_list') || [];
    const L = 'data.attributes.ohlcv_list';
    const fields = [[`${L}.length`, 'daily candles returned']];
    if (list.length) {
      let hi = 0, lo = 0;
      list.forEach((c, i) => { if (c[2] > list[hi][2]) hi = i; if (c[3] < list[lo][3]) lo = i; });
      const last = list.length - 1;
      fields.push(
        [`${L}[0][4]`, 'latest daily close USD'],
        [`${L}[${last}][1]`, `open USD ${list.length} days ago`],
        [`${L}[${hi}][2]`, `highest daily high USD in window`],
        [`${L}[${lo}][3]`, `lowest daily low USD in window`],
        [`${L}[0][5]`, 'latest day volume USD'],
      );
    }
    const rc = record(rec, 'pool_ohlcv', r, fields, list.length ? `window: ${list.length} daily candles, newest first` : null);
    return { receipt: rc.id, ok: r.status === 200, candles: list.length };
  },

  async top_holders(rec, { address }) {
    if (!isSolAddress(address)) return { error: 'not a Solana address' };
    if (!hasProKey()) {
      const rc = rec.add({
        tool: 'top_holders', source: 'coingecko', status: 'unavailable',
        request: { method: 'GET', url: `https://pro-api.coingecko.com/api/v3/onchain/networks/solana/tokens/${address}/top_holders` },
        response: null, note: 'needs a CoinGecko Analyst (pro) key; not called',
      });
      return { receipt: rc.id, ok: false, unavailable: 'needs pro key' };
    }
    const r = await onchain(`/networks/solana/tokens/${address}/top_holders`, { holders: 10 });
    const H = 'data.attributes.holders';
    const fields = [];
    for (let i = 0; i < 5; i++) fields.push([`${H}[${i}].percentage`, `holder ${i + 1} share %`], [`${H}[${i}].label`, `holder ${i + 1} label`]);
    const rc = record(rec, 'top_holders', r, fields);
    return { receipt: rc.id, ok: r.status === 200 };
  },

  async category_peers(rec, { category }) {
    if (!categoryList) {
      const r = await coins('/coins/categories/list');
      if (r.status === 200) categoryList = r.json;
    }
    const q = String(category || '').toLowerCase();
    const hit = (categoryList || []).find((c) => c.category_id === q || c.name.toLowerCase() === q);
    if (!hit) return { error: `unknown category "${category}"` };
    const r = await coins('/coins/markets', {
      vs_currency: 'usd', category: hit.category_id, order: 'market_cap_desc', per_page: 6, page: 1,
      price_change_percentage: '7d',
    });
    const rows = Array.isArray(r.json) ? r.json : [];
    const fields = rows.flatMap((_, i) => [
      [`[${i}].symbol`, `peer ${i + 1} symbol`],
      [`[${i}].market_cap`, `peer ${i + 1} market cap USD`],
      [`[${i}].total_volume`, `peer ${i + 1} 24h volume USD`],
      [`[${i}].price_change_percentage_7d_in_currency`, `peer ${i + 1} price change 7d %`],
    ]);
    const rc = record(rec, 'category_peers', r, fields, `category: ${hit.name}`);
    return { receipt: rc.id, ok: r.status === 200, peers: rows.map((x) => x.symbol) };
  },

  async coin_insights(rec, { coin_id }) {
    if (!hasProKey()) {
      const rc = rec.add({
        tool: 'coin_insights', source: 'coingecko', status: 'unavailable',
        request: { method: 'GET', url: `https://pro-api.coingecko.com/api/v3/insights?coin_id=${encodeURIComponent(coin_id)}` },
        response: null, note: 'needs a CoinGecko Analyst (pro) key; not called',
      });
      return { receipt: rc.id, ok: false, unavailable: 'needs pro key' };
    }
    const r = await coins('/insights', { coin_id, per_page: 3 });
    const fields = [0, 1, 2].flatMap((i) => [[`[${i}].title`, `insight ${i + 1} title`], [`[${i}].posted_at`, `insight ${i + 1} posted at`]]);
    const rc = record(rec, 'coin_insights', r, fields);
    return { receipt: rc.id, ok: r.status === 200 };
  },

  async wallet_holdings(rec, { wallet }) {
    if (!isSolAddress(wallet)) return { error: 'not a Solana address' };
    const url = mainnetRpc();
    const raw = await walletBalances(wallet, url);
    const response = { lamports: raw.lamports, legacy: raw.legacy, t22: raw.t22 };
    // Sum balances per mint, remembering where each amount sits in the raw response.
    const byMint = new Map();
    for (const prog of ['legacy', 't22']) {
      (raw[prog]?.value || []).forEach((acc, i) => {
        const info = acc.account.data.parsed.info;
        const path = `${prog}.value[${i}].account.data.parsed.info.tokenAmount.uiAmountString`;
        const amt = toNum(info.tokenAmount.uiAmountString);
        if (!amt) return;
        const cur = byMint.get(info.mint) || { mint: info.mint, amount: 0, paths: [] };
        cur.amount += amt; cur.paths.push(path);
        byMint.set(info.mint, cur);
      });
    }
    const sol = raw.lamports.value / 1e9;
    const balRc = rec.add({
      tool: 'wallet_holdings', source: 'solana-rpc (mainnet)',
      request: { method: 'POST', url, rpc: [`getBalance ${wallet}`, `getTokenAccountsByOwner ${wallet} (Token + Token-2022)`] },
      status: 'ok', response, fields: [['lamports.value', 'SOL balance in lamports']],
      note: `${byMint.size} token mints with a balance`,
    });
    // Price SOL + up to 89 mints with CoinGecko onchain multi-token calls (30 per call).
    // Mints with the largest raw balances go first; each call is its own receipt.
    const mints = [WSOL_MINT, ...[...byMint.values()].sort((x, y) => y.amount - x.amount).map((h) => h.mint).slice(0, 89)];
    const found = new Map();
    const priceReceipts = [];
    for (let k = 0; k < mints.length; k += 30) {
      const r = await onchain(`/networks/solana/tokens/multi/${mints.slice(k, k + 30).join(',')}`);
      const rows = getPath(r.json, 'data') || [];
      const rc = record(rec, 'token_prices', r, [], `${rows.length} of ${mints.slice(k, k + 30).length} tokens found`);
      priceReceipts.push(rc.id);
      rows.forEach((t, i) => found.set(t.attributes.address, { rid: rc.id, i, symbol: t.attributes.symbol, price: toNum(t.attributes.price_usd) }));
    }
    const pricePath = (m) => `data[${found.get(m).i}].attributes.price_usd`;
    // Derived values: amount x price, each input traced to its receipt and path.
    const rows = [];
    const solP = found.get(WSOL_MINT);
    if (sol > 0 && solP?.price) {
      rows.push({ mint: WSOL_MINT, symbol: 'SOL', amount: sol, price: solP.price,
        inputs: [{ receipt: balRc.id, path: 'lamports.value', note: 'lamports / 1e9' }, { receipt: found.get(WSOL_MINT).rid, path: pricePath(WSOL_MINT) }] });
    }
    for (const h of byMint.values()) {
      const f = found.get(h.mint);
      if (!f?.price) continue;
      rows.push({ mint: h.mint, symbol: f.symbol, amount: h.amount, price: f.price,
        inputs: [...h.paths.map((path) => ({ receipt: balRc.id, path })), { receipt: f.rid, path: pricePath(h.mint) }] });
    }
    rows.forEach((x) => { x.value_usd = x.amount * x.price; });
    rows.sort((a, b) => b.value_usd - a.value_usd);
    const top = rows.slice(0, 8);
    const total = rows.reduce((s, x) => s + x.value_usd, 0);
    const unpriced = byMint.size - rows.filter((x) => x.mint !== WSOL_MINT).length;
    const derived = { op: 'amount x price', holdings: top, total_priced_usd: total, priced_positions: rows.length, unpriced_mints: unpriced, mints_with_balance: byMint.size };
    const fields = [['total_priced_usd', 'total priced value USD'], ['mints_with_balance', 'token mints with a balance'], ['priced_positions', 'priced positions'], ['unpriced_mints', 'mints with no CoinGecko price']];
    top.forEach((_, i) => fields.push(
      [`holdings[${i}].symbol`, `holding ${i + 1} symbol`],
      [`holdings[${i}].mint`, `holding ${i + 1} mint`],
      [`holdings[${i}].amount`, `holding ${i + 1} amount`],
      [`holdings[${i}].value_usd`, `holding ${i + 1} value USD`],
    ));
    if (total > 0) top.forEach((x) => { x.share_pct = (x.value_usd / total) * 100; });
    top.forEach((_, i) => fields.push([`holdings[${i}].share_pct`, `holding ${i + 1} share of priced value %`]));
    const valRc = rec.add({
      tool: 'compute', source: 'derived', request: { method: 'compute', op: 'holdings value = amount x price', inputs: [balRc.id, ...priceReceipts] },
      status: 'ok', response: derived, fields,
    });
    return {
      receipts: [balRc.id, ...priceReceipts, valRc.id],
      top_holdings: top.map((x) => ({ mint: x.mint, symbol: x.symbol, value_usd: Math.round(x.value_usd) })),
    };
  },
};

export async function runTool(rec, name, args) {
  const fn = TOOLS[name];
  if (!fn) return { error: `unknown tool ${name}` };
  try {
    return await fn(rec, args || {});
  } catch (e) {
    return { error: String(e.message || e) };
  }
}
