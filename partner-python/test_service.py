"""Testes sem dependências externas do parceiro Python."""
import base64
import hashlib
import hmac
import json
import os
import sqlite3
import tempfile
import time
import unittest
from pathlib import Path

os.environ.setdefault('JWT_SECRET', 'test-JWT-secret-12345678901234567890')
os.environ.setdefault('HMAC_SECRET', 'test-HMAC-secret-12345678901234567890')
import service


def b64(payload):
    return base64.urlsafe_b64encode(json.dumps(payload, separators=(',', ':')).encode()).decode().rstrip('=')


class InteroperabilityTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.previous = service.DB_PATH
        service.DB_PATH = Path(self.tmp.name) / 'db.sqlite3'
        with sqlite3.connect(service.DB_PATH) as con:
            con.execute('CREATE TABLE requests(reference TEXT PRIMARY KEY, hash TEXT NOT NULL, bank_id TEXT NOT NULL, payload TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP)')
        self.payload = {'reference': 'transfer-001', 'source_account': 'source-uuid',
                        'destination_account': 'destination-uuid', 'bank_id': 'US-ATL',
                        'destination_country': 'US', 'destination_region': 'AMERICA',
                        'amount': '100.00', 'currency': 'MZN', 'target_currency': 'USD'}

    def tearDown(self):
        service.DB_PATH = self.previous
        self.tmp.cleanup()

    def test_hmac_protects_payment_payload(self):
        raw = json.dumps(self.payload).encode()
        signature = 'sha256=' + hmac.new(service.HMAC_SECRET, raw, hashlib.sha256).hexdigest()
        self.assertTrue(service.check_hmac(raw, signature))
        self.assertFalse(service.check_hmac(raw + b' ', signature))

    def test_jwt_validated_independently(self):
        h = b64({'alg': 'HS256', 'typ': 'JWT'})
        p = b64({'iss': 'meridian-core', 'aud': 'meridian-partner', 'role': 'SERVICE',
                 'iat': int(time.time()), 'exp': int(time.time()) + 60})
        base = (h+'.'+p).encode()
        sig = base64.urlsafe_b64encode(hmac.new(service.JWT_SECRET, base, hashlib.sha256).digest()).decode().rstrip('=')
        self.assertTrue(service.decode_jwt(h+'.'+p+'.'+sig))
        self.assertFalse(service.decode_jwt(h+'.'+p+'.bad'))

    def test_partner_currency_country(self):
        self.assertIsNone(service.validate(self.payload))
        self.payload['target_currency'] = 'EUR'
        self.assertEqual(service.validate(self.payload), 'MOEDA_DESTINO_INVALIDA')

    def test_idempotent_receipt(self):
        self.assertEqual(service.authorize(self.payload)[0], 200)
        self.assertTrue(service.authorize(self.payload)[1]['idempotent'])
        self.payload['amount'] = '120.00'
        self.assertEqual(service.authorize(self.payload)[0], 409)


if __name__ == '__main__':
    unittest.main()
