// Local end-to-end run: node --env-file=.env scripts/run.js "JUP" [--no-anchor] [--inject]
import { mkdirSync, writeFileSync } from 'node:fs';
import { runAgent } from '../lib/agent.js';

const args = process.argv.slice(2);
const query = args.filter((a) => !a.startsWith('--')).join(' ');
const bundle = await runAgent({
  query, anchor: !args.includes('--no-anchor'), inject: args.includes('--inject'), store: !args.includes('--no-store'),
  onEvent: (e) => {
    if (e.type === 'step') console.log(`[${e.t}ms] ${e.text}`);
    if (e.type === 'tool_call') console.log(`[${e.t}ms] call ${e.name} ${JSON.stringify(e.args)}${e.coverage ? ' (coverage)' : ''}`);
    if (e.type === 'tool_error') console.log(`  error ${e.name}: ${e.error}`);
    if (e.type === 'receipt') console.log(`  ${e.receipt.id} ${e.receipt.tool} ${e.receipt.status}${e.receipt.cached ? ' (cached)' : ''}`);
  },
});
console.log('\nVERDICT:', bundle.memo.verdict, '\n', bundle.memo.headline.text);
bundle.memo.findings.forEach((f) => console.log(' -', f.text, f.flagged ? '  <FLAGGED>' : ''));
console.log('validation', JSON.stringify(bundle.validation));
console.log('agent', JSON.stringify(bundle.agent));
console.log('hash', bundle.hash, 'anchor', bundle.anchor?.signature, 'url', bundle.bundle_url);
mkdirSync('.runs', { recursive: true });
writeFileSync(`.runs/${query.replace(/\W+/g, '_').slice(0, 40)}.json`, JSON.stringify(bundle, null, 1));
