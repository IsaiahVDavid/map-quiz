// Small local server for development: node scripts/serve.js
// (Opening index.html directly works too.)
const http = require('http');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };

http.createServer((req, res) => {
  const name = req.url.split('?')[0];
  const file = path.join(root, name === '/' ? 'index.html' : path.normalize(name));
  const type = types[path.extname(file)];
  if (!type || !file.startsWith(root + path.sep) || !fs.existsSync(file)) {
    res.writeHead(404).end('Not found');
    return;
  }
  res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store' });
  fs.createReadStream(file).pipe(res);
}).listen(5173, '127.0.0.1', () => console.log('http://localhost:5173'));
