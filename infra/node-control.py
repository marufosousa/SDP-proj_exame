"""Controlador de nós Docker, EXCLUSIVAMENTE para laboratório local.
Não publicar a porta deste serviço; o socket Docker tem privilégios de anfitrião.
"""
import hashlib
import hmac
import http.client
import json
import os
import socket
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import quote, urlencode

SECRET = os.environ['NODE_CONTROL_SECRET'].encode()
PROJECT = os.getenv('DOCKER_PROJECT', 'global-scale-system')
ALLOWED = {'AFRICA': 'africa', 'EUROPE': 'europe', 'AMERICA': 'america', 'ASIA': 'asia'}
SOCK = '/var/run/docker.sock'


class DockerConnection(http.client.HTTPConnection):
    def __init__(self):
        super().__init__('docker', timeout=12)

    def connect(self):
        self.sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        self.sock.settimeout(12)
        self.sock.connect(SOCK)


def docker(method, path):
    connection = DockerConnection()
    try:
        connection.request(method, path, headers={'Content-Length': '0'})
        response = connection.getresponse()
        data = response.read(1000000)
        if response.status >= 400:
            raise RuntimeError('DOCKER_ENGINE_' + str(response.status))
        return json.loads(data) if data else None
    finally:
        connection.close()


def container_for(node):
    service = ALLOWED.get(node)
    if not service:
        raise ValueError('NODE_INVALID')
    filters = {'label': [f'com.docker.compose.project={PROJECT}',
                         f'com.docker.compose.service={service}']}
    path = '/containers/json?all=1&' + urlencode({'filters': json.dumps(filters)})
    containers = docker('GET', path)
    if len(containers) != 1:
        raise RuntimeError('NODE_CONTAINER_NOT_FOUND')
    return containers[0]


def status():
    """Uma falha ao consultar um container não deve fazer todos parecer OFFLINE."""
    nodes = {}
    for node in ALLOWED:
        try:
            info = container_for(node)
            nodes[node] = {
                'container': info['Id'][:12],
                'running': info.get('State') == 'running',
                'state': info.get('State', 'unknown'),
                'health': info.get('Status', ''),
            }
        except (RuntimeError, OSError, ValueError) as exc:
            nodes[node] = {'container': None, 'running': None,
                           'state': 'unknown', 'health': '', 'error': str(exc)[:150]}
    return nodes


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        print('%s %s' % (self.address_string(), fmt % args), flush=True)

    def send_json(self, code, data):
        payload = json.dumps(data, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Content-Length', str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def authenticated(self, raw):
        try:
            ts = self.headers.get('X-Timestamp', '')
            if abs(time.time() - int(ts)) > 30:
                return False
            actual = self.headers.get('X-Signature', '')
            expected = hmac.new(SECRET, ts.encode() + b'\n' + raw, hashlib.sha256).hexdigest()
            return hmac.compare_digest(actual, expected)
        except (ValueError, OverflowError):
            return False

    def handle_call(self, method):
        length = int(self.headers.get('Content-Length', '0'))
        if length < 0 or length > 4096:
            return self.send_json(413, {'error': 'INVALID_BODY'})
        raw = self.rfile.read(length)
        if not self.authenticated(raw):
            return self.send_json(403, {'error': 'FORBIDDEN'})
        try:
            if method == 'GET' and self.path == '/status':
                return self.send_json(200, {'nodes': status(), 'mode': 'docker'})
            if method == 'POST' and self.path == '/power':
                data = json.loads(raw)
                node = data.get('node')
                running = data.get('running')
                if node not in ALLOWED or not isinstance(running, bool):
                    return self.send_json(400, {'error': 'INVALID_NODE_ACTION'})
                before = container_for(node)
                if (before.get('State') == 'running') != running:
                    docker('POST', '/containers/' + quote(before['Id'], safe='') +
                           ('/start' if running else '/stop?t=8'))
                after = container_for(node)
                return self.send_json(200, {'node': node, 'running': after.get('State') == 'running',
                                            'state': after.get('State'), 'container': after['Id'][:12]})
            return self.send_json(404, {'error': 'NOT_FOUND'})
        except (RuntimeError, OSError, ValueError, json.JSONDecodeError) as exc:
            self.send_json(503, {'error': str(exc)[:150]})

    def do_GET(self):
        self.handle_call('GET')

    def do_POST(self):
        self.handle_call('POST')


if __name__ == '__main__':
    print('Banco Meridian: controlo restrito de nós Docker iniciado', flush=True)
    ThreadingHTTPServer(('0.0.0.0', 8787), Handler).serve_forever()
