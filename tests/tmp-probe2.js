// Scratch: fetch a URL, save to file, grep for keywords.
const url = process.argv[2];
const out = process.argv[3];
const kws = (process.argv[4] || '').split('|').filter(Boolean);
(async () => {
  const r = await fetch(url, { signal: AbortSignal.timeout(120000) });
  const t = await r.text();
  console.log('status', r.status, 'len', t.length);
  require('fs').writeFileSync(out, t);
  for (const kw of kws) {
    const re = new RegExp('.{0,160}' + kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '.{0,220}', 'gi');
    const m = t.match(re) || [];
    console.log('\n=== ' + kw + ' (' + m.length + ') ===');
    console.log(m.slice(0, 12).join('\n'));
  }
})().catch(e => { console.log('ERR', e.message); process.exit(1); });