// Builds deploy/uno-drum-sound-pack-builder-v<version>.zip (for instance uno-drum-sound-pack-builder-v0.1.zip): just the files a web host needs (no tests, tools, server or docs).
// Extract it inside the folder you want the site in (for example public_html/uno on cPanel hosting).
// Usage: node tools/make-deploy-zip.js            pack the version in index.html, then move index.html on to the next one
//        node tools/make-deploy-zip.js --same     pack again without moving the version on (a fix to the zip just made)
//        node tools/make-deploy-zip.js --version 1.0   pack as this version (for instance the first official release)
// Versioning (the user's rule, 2026-11-27, as in the UNO Drum Editor): the title shows the version ("UNO Drum Sound Pack Builder 0.2");
// each zip packed moves it on by 0.1 (0.2 > 0.3 > 0.4 …), so the version in index.html is always the one the next zip will have.
// CHANGES.md lists what each one brings.
const fs = require('fs');
const path = require('path');
const F = require('../js/format.js');
const { UnoZip } = require('../js/zip.js');

const ROOT = path.join(__dirname, '..');
const outPath = v => path.join(ROOT, 'deploy', 'uno-drum-sound-pack-builder-v' + v + '.zip'); // the version in the name: uno-drum-sound-pack-builder-v0.1.zip

// the version: in the title bar (<span class="version">) and the page title
const INDEX = path.join(ROOT, 'index.html');
const VERSION_SPAN = /(<span class="version">)(\d+)\.(\d+)(<\/span>)/, VERSION_TITLE = /(<title>UNO Drum Sound Pack Builder )(\d+)\.(\d+)(<)/;
const args = process.argv.slice(2), at = args.indexOf('--version');
let html = fs.readFileSync(INDEX, 'utf8');
const m = VERSION_SPAN.exec(html), t = VERSION_TITLE.exec(html);
if (!m || !t) throw new Error('index.html: no version in the title bar or the page title');
if (m[2] + '.' + m[3] !== t[2] + '.' + t[3]) throw new Error('index.html: the title bar says ' + m[2] + '.' + m[3] + ', the page title ' + t[2] + '.' + t[3]);
const setVersion = v => { const [a, b] = v.split('.'); html = html.replace(VERSION_SPAN, '$1' + a + '.' + b + '$4').replace(VERSION_TITLE, '$1' + a + '.' + b + '$4'); fs.writeFileSync(INDEX, html); };
let version = m[2] + '.' + m[3];
if (at >= 0) { const v = args[at + 1]; if (!/^\d+\.\d+$/.test(v || '')) throw new Error('--version needs a number such as 1.0'); version = v; setVersion(v); }
const changes = path.join(ROOT, 'CHANGES.md');
if (!fs.existsSync(changes) || !new RegExp('^## ' + version.replace('.', '\\.') + '\\b', 'm').test(fs.readFileSync(changes, 'utf8'))) console.warn('note: CHANGES.md has no "## ' + version + '" section');

const files = [];
const add = (rel, abs) => files.push({ name: rel.split(path.sep).join('/'), data: new Uint8Array(fs.readFileSync(abs || path.join(ROOT, rel))) });
const addDir = (rel, ext) => fs.readdirSync(path.join(ROOT, rel)).sort().filter(n => ext.test(n)).forEach(n => add(path.join(rel, n)));

add('index.html');
add('favicon.ico');
add('CHANGES.md'); // shown in the Help (Change history)
addDir('css', /\.css$/);
addDir('js', /\.js$/);
addDir('img/help', /\.png$/);
add('.htaccess', path.join(ROOT, 'deploy', '.htaccess'));

(async () => {
  const blob = UnoZip.makeZip(files, F.crc32);
  fs.writeFileSync(outPath(version), Buffer.from(await blob.arrayBuffer()));
  const total = files.reduce((a, f) => a + f.data.length, 0);
  console.log('wrote', outPath(version));
  console.log(files.length + ' files, ' + (total / 1024).toFixed(0) + ' KB uncompressed:');
  files.forEach(f => console.log('  ' + f.name));
  console.log('version ' + version + ' packed');
  if (!args.includes('--same')) {
    const [a, b] = version.split('.').map(Number), next = a + '.' + (b + 1);
    setVersion(next);
    console.log('index.html moved on to ' + next + ' (the next zip)');
  }
})();
