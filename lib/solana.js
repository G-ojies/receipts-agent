// Minimal Solana helpers with no dependencies: base58, a Memo-program transaction
// signed with Node's built-in ed25519, JSON-RPC calls, and SPL balance reads.
import { createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { sleep } from './util.js';

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
export const MEMO_PROGRAM = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
export const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
export const WSOL_MINT = 'So11111111111111111111111111111111111111112';

export function b58encode(bytes) {
  let n = 0n;
  for (const b of bytes) n = n * 256n + BigInt(b);
  let out = '';
  while (n > 0n) { out = ALPHABET[Number(n % 58n)] + out; n /= 58n; }
  for (const b of bytes) { if (b === 0) out = '1' + out; else break; }
  return out;
}

export function b58decode(str) {
  let n = 0n;
  for (const c of str) {
    const i = ALPHABET.indexOf(c);
    if (i < 0) throw new Error('bad base58');
    n = n * 58n + BigInt(i);
  }
  const bytes = [];
  while (n > 0n) { bytes.unshift(Number(n % 256n)); n /= 256n; }
  for (const c of str) { if (c === '1') bytes.unshift(0); else break; }
  return Uint8Array.from(bytes);
}

function compactU16(n) {
  const out = [];
  for (;;) {
    let b = n & 0x7f; n >>= 7;
    if (n) { out.push(b | 0x80); } else { out.push(b); return out; }
  }
}

export function loadPayer(secret = process.env.SOLANA_PAYER_SECRET) {
  if (!secret) return null;
  const arr = Uint8Array.from(JSON.parse(secret));
  if (arr.length !== 64) throw new Error('SOLANA_PAYER_SECRET must be a 64-byte JSON array');
  const seed = Buffer.from(arr.slice(0, 32));
  const der = Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]);
  const privateKey = createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
  const pubDer = createPublicKey(privateKey).export({ format: 'der', type: 'spki' });
  const pub = Uint8Array.from(pubDer.subarray(pubDer.length - 32));
  if (Buffer.compare(Buffer.from(pub), Buffer.from(arr.slice(32))) !== 0) throw new Error('payer secret and public key do not match');
  return { publicKey: b58encode(pub), pubBytes: pub, privateKey };
}

export async function rpc(url, method, params) {
  let last;
  for (let i = 0; i < 4; i++) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      });
      const json = await res.json();
      if (res.status === 429) { last = new Error('RPC rate limited'); await sleep(1500 * (i + 1)); continue; }
      if (json.error) throw new Error(`${method}: ${json.error.message}`);
      return json.result;
    } catch (e) {
      last = e;
      await sleep(800 * (i + 1));
    }
  }
  throw last;
}

export const devnetRpc = () => process.env.SOLANA_DEVNET_RPC || 'https://api.devnet.solana.com';
export const mainnetRpc = () => process.env.SOLANA_MAINNET_RPC || 'https://api.mainnet-beta.solana.com';

// Build, sign and send a legacy transaction with one Memo instruction. The payer is
// the only signer and is listed as a signer of the memo, so the memo is attributable.
export async function sendMemo(text, payer = loadPayer(), url = devnetRpc()) {
  if (!payer) throw new Error('no devnet payer configured');
  const data = Buffer.from(text, 'utf8');
  if (data.length > 560) throw new Error('memo too long');
  const { value } = await rpc(url, 'getLatestBlockhash', [{ commitment: 'confirmed' }]);
  const blockhash = b58decode(value.blockhash);
  const memoProgram = b58decode(MEMO_PROGRAM);
  const message = Buffer.from([
    1, 0, 1, // header: 1 signer, 0 readonly signed, 1 readonly unsigned
    ...compactU16(2), ...payer.pubBytes, ...memoProgram,
    ...blockhash,
    ...compactU16(1), // one instruction
    1, // program id index (memo)
    ...compactU16(1), 0, // accounts: payer (signer)
    ...compactU16(data.length), ...data,
  ]);
  const signature = sign(null, message, payer.privateKey);
  const tx = Buffer.concat([Buffer.from(compactU16(1)), signature, message]);
  const sig = await rpc(url, 'sendTransaction', [tx.toString('base64'), { encoding: 'base64', preflightCommitment: 'confirmed' }]);
  for (let i = 0; i < 30; i++) {
    await sleep(1000);
    const st = await rpc(url, 'getSignatureStatuses', [[sig]]);
    const s = st.value[0];
    if (s && s.err) throw new Error('memo tx failed: ' + JSON.stringify(s.err));
    if (s && (s.confirmationStatus === 'confirmed' || s.confirmationStatus === 'finalized')) return { signature: sig, slot: s.slot };
  }
  return { signature: sig, slot: null, unconfirmed: true };
}

// Recent memos written by the payer (newest first). The RPC returns the memo text.
export async function recentMemos(address, limit = 25, url = devnetRpc()) {
  const sigs = await rpc(url, 'getSignaturesForAddress', [address, { limit }]);
  return sigs
    .filter((s) => s.memo && !s.err)
    .map((s) => ({ signature: s.signature, slot: s.slot, block_time: s.blockTime, memo: s.memo.replace(/^\[\d+\]\s*/, '') }));
}

// SPL + SOL balances of a wallet on mainnet. Returns the raw RPC result bodies too,
// so they can be recorded as receipts.
export async function walletBalances(owner, url = mainnetRpc()) {
  const [lamports, legacy, t22] = await Promise.all([
    rpc(url, 'getBalance', [owner, { commitment: 'confirmed' }]),
    rpc(url, 'getTokenAccountsByOwner', [owner, { programId: TOKEN_PROGRAM }, { encoding: 'jsonParsed', commitment: 'confirmed' }]),
    rpc(url, 'getTokenAccountsByOwner', [owner, { programId: TOKEN_2022_PROGRAM }, { encoding: 'jsonParsed', commitment: 'confirmed' }]),
  ]);
  return { lamports, legacy, t22 };
}

// Parsed account info (mainnet). For a mint this includes supply, decimals and the
// mint/freeze authorities, read straight from chain.
export async function accountInfo(address, url = mainnetRpc()) {
  return rpc(url, 'getAccountInfo', [address, { encoding: 'jsonParsed', commitment: 'confirmed' }]);
}
