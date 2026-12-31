const fs = require('fs');
const t = fs.readFileSync(__dirname + '/tmp-main.js', 'utf8');
const paths = [...new Set([...t.matchAll(/path:\s*"([^"]+)"/g)].map(m => m[1]))];
console.log('ROUTE PATHS:\n' + paths.join('\n'));
for (const kw of ['component-details', 'community-details', 'samvaad', 'convening', 'coven', 'ecosystem']) {
  const i = t.toLowerCase().indexOf(kw);
  console.log('\nKEYWORD', kw, 'idx', i, i >= 0 ? JSON.stringify(t.slice(Math.max(0, i - 200), i + 400)) : '');
}