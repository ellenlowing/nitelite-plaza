#!/usr/bin/env python3
"""Static server for the Mii lobby, plus one endpoint so the page can save its tuned settings:
   POST /api/settings  (JSON body)  ->  writes settings.json next to this file.
Run:  python3 serve.py   (serves http://localhost:8765, local machine only)"""
import json, os
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.abspath(__file__))
PORT = 8765

class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=ROOT, **k)

    def do_POST(self):
        if self.path != '/api/settings':
            return self.send_error(404)
        try:
            n = int(self.headers.get('Content-Length', 0))
            if n <= 0 or n > 100_000:
                raise ValueError('bad size')
            data = json.loads(self.rfile.read(n))
            if not isinstance(data, dict):
                raise ValueError('not an object')
            tmp = os.path.join(ROOT, 'settings.json.tmp')
            with open(tmp, 'w') as f:
                json.dump(data, f, indent=2); f.write('\n')
            os.replace(tmp, os.path.join(ROOT, 'settings.json'))
            body = b'{"ok":true}'
            self.send_response(200)
        except Exception as e:
            body = json.dumps({'ok': False, 'error': str(e)}).encode()
            self.send_response(400)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

if __name__ == '__main__':
    print(f'Mii lobby on http://localhost:{PORT}  (Ctrl-C to stop)')
    ThreadingHTTPServer(('127.0.0.1', PORT), Handler).serve_forever()
