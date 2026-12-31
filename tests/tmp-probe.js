// Scratch probe for debugging the live dashboard page.
const url = process.argv[2] || 'https://shikshagraha.org/';
(async () => {
  const r = await fetch(url, { signal: AbortSignal.timeout(30000) });
  const t = await r.text();
  console.log('status', r.status, 'len', t.length, 'url', r.url);
  require('fs').writeFileSync(__dirname + '/tmp-page.html', t);
  const hrefs = [...new Set(t.match(/href="[^"]*"/g) || [])];
  console.log(hrefs.filter(x => /eco|clima|dharma|dashboard|impact|samvaad/i.test(x)).join('\n'));
  console.log('svg count', (t.match(/<svg/gi) || []).length);
})().catch(e => { console.log('ERR', e.message); process.exit(1); });