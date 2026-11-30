// Tiny static file server so Web MIDI / WebUSB work (they need https:// or http://localhost).
// Usage: node serve.js [port]   then open http://localhost:8080
// Listens on 127.0.0.1 only, so nothing is exposed to the network.
const http = require('http');
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname);
const port = +process.argv[2] || 8080;
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.md': 'text/plain; charset=utf-8' };

http.createServer((req, res) => {
  let url;
  try { url = decodeURIComponent(req.url.split('?')[0]); } catch (e) { res.writeHead(400); return res.end('Bad request'); }
  const file = path.resolve(root, '.' + (url === '/' ? '/index.html' : url));
  // only serve files inside this folder (not e.g. a sibling folder whose name starts the same)
  if (file !== root && !file.startsWith(root + path.sep)) { res.writeHead(403); return res.end('Forbidden'); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': types[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
}).listen(port, '127.0.0.1', () => console.log('UNO Drum Sound Pack Builder: http://localhost:' + port))
  .on('error', e => { console.error(e.code === 'EADDRINUSE' ? 'Port ' + port + ' is in use; try: node serve.js 8081' : e.message); process.exit(1); });
