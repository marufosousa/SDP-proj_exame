"""Banco parceiro simulado: HTTPS/JSON, JWT independente, HMAC e recibos idempotentes."""
import base64
import hashlib
import hmac
import json
import os
import sqlite3
import ssl
from decimal import Decimal, InvalidOperation
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import RLock
from time import time

DATA_DIR = Path(os.environ.get('PARTNER_DATA_DIR', '/data'))
DB_PATH = DATA_DIR / 'partner.sqlite3'
JWT_SECRET = os.environ['JWT_SECRET'].encode('utf-8')
HMAC_SECRET = os.environ['HMAC_SECRET'].encode('utf-8')
BANKS = {entry['id']: entry for entry in json.loads((Path(__file__).parent/'banks.json').read_text('utf-8'))}
LOCK = RLock()


def decode_jwt(token):
    try:
        h, p, s = token.split('.')
        message = (h + '.' + p).encode('ascii')
        signature = base64.urlsafe_b64decode(s + '=' * (-len(s) % 4))
        expected = hmac.new(JWT_SECRET, message, hashlib.sha256).digest()
        if not hmac.compare_digest(signature, expected):
            return False
        header = json.loads(base64.urlsafe_b64decode(h + '=' * (-len(h) % 4)))
        payload = json.loads(base64.urlsafe_b64decode(p + '=' * (-len(p) % 4)))
        return (header.get('alg') == 'HS256' and header.get('typ') == 'JWT' and
                payload.get('iss') == 'meridian-core' and payload.get('aud') == 'meridian-partner' and
                payload.get('role') == 'SERVICE' and isinstance(payload.get('exp'), (int, float)) and
                payload['exp'] > time() and isinstance(payload.get('iat'), (int, float)) and
                payload['iat'] <= time() + 60)
    except (ValueError, TypeError, KeyError, json.JSONDecodeError):
        return False


def validate(payload):
    bank = BANKS.get(payload.get('bank_id'))
    if not bank:
        return 'BANCO_DESCONHECIDO'
    for key in ('reference', 'source_account', 'destination_account'):
        if not isinstance(payload.get(key), str) or not payload[key].strip() or len(payload[key]) > 160:
            return 'REFERENCIA_INVALIDA'
    if payload['source_account'] == payload['destination_account']:
        return 'MESMA_CONTA'
    if payload.get('destination_country') != bank['country'] or payload.get('destination_region') != bank['region']:
        return 'DESTINO_INCONSISTENTE'
    if payload.get('target_currency') != bank['currency']:
        return 'MOEDA_DESTINO_INVALIDA'
    if payload.get('currency') not in ('MZN', 'USD', 'EUR', 'GBP', 'ZAR'):
        return 'MOEDA_INVALIDA'
    try:
        amount = Decimal(str(payload['amount']))
        if not amount.is_finite() or amount <= 0 or amount.as_tuple().exponent < -2:
            return 'MONTANTE_INVALIDO'
    except (KeyError, InvalidOperation, TypeError, ValueError):
        return 'MONTANTE_INVALIDO'
    return None


def check_hmac(raw, signature):
    if not signature or not signature.startswith('sha256='):
        return False
    digest = hmac.new(HMAC_SECRET, raw, hashlib.sha256).hexdigest()
    return hmac.compare_digest(digest, signature.removeprefix('sha256='))


def authorize(payload):
    # Recibos são gravados antes de confirmar a autorização ao serviço Node.js.
    reference = payload['reference']
    content_hash = hashlib.sha256(json.dumps(payload, sort_keys=True, separators=(',', ':')).encode()).hexdigest()
    with LOCK, sqlite3.connect(DB_PATH, timeout=15) as con:
        con.execute('BEGIN IMMEDIATE')
        existing = con.execute('SELECT hash, bank_id FROM requests WHERE reference=?', (reference,)).fetchone()
        if existing and existing[0] != content_hash:
            return (409, {'accepted': False, 'reason': 'IDEMPOTENCY_CONFLICT'})
        if not existing:
            con.execute('INSERT INTO requests(reference, hash, bank_id, payload, status) VALUES(?,?,?,?,?)',
                        (reference, content_hash, payload['bank_id'], json.dumps(payload, ensure_ascii=False), 'AUTHORIZED'))
        con.commit()
    return (200, {'accepted': True, 'status': 'AUTHORIZED', 'partner_reference': f"BP-{payload['bank_id']}-{reference[:12]}", 'bank_id': payload['bank_id'], 'idempotent': bool(existing)})


class Handler(BaseHTTPRequestHandler):
    def send_json(self, status, obj):
        body = json.dumps(obj, ensure_ascii=False, separators=(',', ':')).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == '/health':
            return self.send_json(200, {'service': 'meridian-partner-python', 'status': 'ONLINE', 'banks': len(BANKS)})
        if self.path == '/receipts':
            bearer = self.headers.get('Authorization', '').removeprefix('Bearer ')
            if not decode_jwt(bearer):
                return self.send_json(401, {'error': 'AUTH_REQUIRED'})
            with LOCK, sqlite3.connect(DB_PATH) as con:
                con.row_factory = sqlite3.Row
                rows = [dict(r) for r in con.execute('SELECT reference,bank_id,status,created_at FROM requests ORDER BY created_at DESC LIMIT 100')]
            return self.send_json(200, {'receipts': rows})
        return self.send_json(404, {'error': 'NOT_FOUND'})

    def do_POST(self):
        if self.path != '/validate-transfer':
            return self.send_json(404, {'error': 'NOT_FOUND'})
        if not decode_jwt(self.headers.get('Authorization', '').removeprefix('Bearer ')):
            return self.send_json(401, {'accepted': False, 'reason': 'INVALID_JWT'})
        try:
            length = int(self.headers.get('Content-Length', '0'))
            if not 0 < length <= 16384:
                return self.send_json(413, {'accepted': False, 'reason': 'PAYLOAD_SIZE'})
            raw = self.rfile.read(length)
            if not check_hmac(raw, self.headers.get('X-Meridian-Signature', '')):
                return self.send_json(401, {'accepted': False, 'reason': 'INVALID_HMAC'})
            payload = json.loads(raw)
            if not isinstance(payload, dict):
                return self.send_json(400, {'accepted': False, 'reason': 'INVALID_JSON'})
            problem = validate(payload)
            if problem:
                return self.send_json(422, {'accepted': False, 'reason': problem})
            status, result = authorize(payload)
            return self.send_json(status, result)
        except (ValueError, json.JSONDecodeError, UnicodeDecodeError, sqlite3.Error):
            return self.send_json(400, {'accepted': False, 'reason': 'INVALID_REQUEST'})

    def log_message(self, fmt, *args):
        print('%s %s' % (self.address_string(), fmt % args), flush=True)


def run():
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute('PRAGMA journal_mode=WAL')
        conn.execute('CREATE TABLE IF NOT EXISTS requests(reference TEXT PRIMARY KEY, hash TEXT NOT NULL, bank_id TEXT NOT NULL, payload TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)')
    server = ThreadingHTTPServer(('0.0.0.0', 8444), Handler)
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.minimum_version = ssl.TLSVersion.TLSv1_2
    ctx.load_cert_chain(os.environ.get('PARTNER_CERT', '/certs/bridge.crt'), os.environ.get('PARTNER_KEY', '/certs/bridge.key'))
    server.socket = ctx.wrap_socket(server.socket, server_side=True)
    print('Banco parceiro Python HTTPS/JSON pronto na porta 8444', flush=True)
    server.serve_forever()


if __name__ == '__main__':
    run()
