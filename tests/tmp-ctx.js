const fs = require('fs');
const t = fs.readFileSync(__dirname + '/tmp-main.js', 'utf8');
function ctx(kw, before = 300, after = 600, max = 6) {
  let i = -1, c = 0;
  console.log('\n##### ' + kw);
  while ((i = t.indexOf(kw, i + 1)) >= 0 && c < max) {
    console.log('--- @' + i + '\n' + t.slice(Math.max(0, i - before), i + kw.length + after));
    c++;
  }
}
ctx('program-details', 400, 500, 4);
ctx('community-view', 300, 300, 4);
