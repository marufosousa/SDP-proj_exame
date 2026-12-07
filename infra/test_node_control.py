"""Testes do controlador sem acesso real ao Docker Engine."""
import hashlib
import hmac
import http.client
import importlib.util
import json
import os
import threading
import time
import unittest
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch

os.environ['NODE_CONTROL_SECRET'] = 'local-test-secret'
spec = importlib.util.spec_from_file_location('node_control', Path(__file__).with_name('node-control.py'))
control = importlib.util.module_from_spec(spec)
spec.loader.exec_module(control)


class ControllerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(('127.0.0.1', 0), control.Handler)
        cls.port = cls.server.server_address[1]
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def request(self, path, data=None, valid=True):
        raw = json.dumps(data).encode() if data is not None else b''
        timestamp = str(int(time.time()))
        signature = hmac.new(b'local-test-secret', timestamp.encode() + b'\n' + raw, hashlib.sha256).hexdigest()
        if not valid:
            signature = '0' * 64
        con = http.client.HTTPConnection('127.0.0.1', self.port, timeout=3)
        try:
            con.request('POST' if data is not None else 'GET', path, body=raw,
                        headers={'X-Timestamp': timestamp, 'X-Signature': signature,
                                 'Content-Type': 'application/json'})
            resp = con.getresponse()
            return resp.status, json.loads(resp.read())
        finally:
            con.close()

    def test_status_requires_hmac(self):
        status, _ = self.request('/status', valid=False)
        self.assertEqual(status, 403)

    def test_only_allowed_nodes(self):
        status, _ = self.request('/power', {'node':'coordinator', 'running':False})
        self.assertEqual(status, 400)

    def test_failure_of_one_container_does_not_hide_other_nodes(self):
        def fake_container(node):
            if node == 'AFRICA':
                raise RuntimeError('NODE_CONTAINER_NOT_FOUND')
            return {'Id': 'abcdef0123456789', 'State': 'running', 'Status': 'Up'}
        with patch.object(control, 'container_for', side_effect=fake_container):
            status, data = self.request('/status')
            self.assertEqual(status, 200)
            self.assertIsNone(data['nodes']['AFRICA']['running'])
            for node in ['EUROPE', 'AMERICA', 'ASIA']:
                self.assertTrue(data['nodes'][node]['running'])

    def test_power_request_targets_only_one_node(self):
        running = {'AFRICA': True, 'EUROPE': True, 'AMERICA': True, 'ASIA': True}
        node_ids = {n: (n.lower() + '0'*15) for n in running}
        def fake_container(node):
            return {'Id': node_ids[node], 'State': 'running' if running[node] else 'exited'}
        def fake_docker(method, path):
            if method == 'POST':
                for node, ident in node_ids.items():
                    if ident in path:
                        running[node] = '/start' in path
                        return None
                raise ValueError('unexpected container id')
        with patch.object(control, 'container_for', side_effect=fake_container), patch.object(control, 'docker', side_effect=fake_docker):
            status, payload = self.request('/power', {'node': 'AFRICA', 'running': False})
            self.assertEqual(status, 200)
            self.assertFalse(running['AFRICA'])
            self.assertTrue(all(running[n] for n in ['EUROPE', 'AMERICA', 'ASIA']))

    def test_start_and_stop_whitelisted_node(self):
        running = {'AFRICA': True}
        def fake_container(node):
            return {'Id':'abcdef0123456789', 'State':'running' if running['AFRICA'] else 'exited'}
        def fake_docker(method, path):
            if '/stop' in path:
                running['AFRICA'] = False
            elif '/start' in path:
                running['AFRICA'] = True
        with patch.object(control, 'container_for', side_effect=fake_container), patch.object(control, 'docker', side_effect=fake_docker):
            status, out = self.request('/power', {'node':'AFRICA', 'running':False})
            self.assertEqual(status, 200)
            self.assertEqual(out['running'], False)
            status, out = self.request('/power', {'node':'AFRICA', 'running':True})
            self.assertEqual(status, 200)
            self.assertEqual(out['running'], True)


if __name__ == '__main__':
    unittest.main()
