// 내 PC에서 앱을 열어 보기 위한 작은 서버: node serve.js
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };
const PORT = 5173;

http.createServer((req, res) => {
  const name = new URL(req.url, 'http://localhost').pathname.slice(1) || 'index.html';
  const file = path.resolve(__dirname, name);
  const type = TYPES[path.extname(file)];
  if (!file.startsWith(__dirname + path.sep) || !type || name.startsWith('.')) {
    res.writeHead(404).end();
    return;
  }
  fs.readFile(file, (error, body) => {
    if (error) return res.writeHead(404).end();
    res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store' }).end(body);
  });
}).listen(PORT, '127.0.0.1', () => console.log(`http://localhost:${PORT}`));
