"""Verifica o isolamento do Firebase sem usar dados reais nem contactar a Google."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from xml.etree.ElementTree import parse

TOOL = Path(__file__).with_name('prepare_apk.py').resolve()
PACKAGE = 'mz.levago.levago.nova'


def client(package, app_id):
    return {'client_info': {'android_client_info': {'package_name': package},
                            'mobilesdk_app_id': '1:123:android:' + app_id},
            'api_key': [{'current_key': 'example'}]}


class Firebase(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name)
        app = self.path / 'android/app'
        self.res = app / 'src/main/res/values/firebase.xml'
        self.res.parent.mkdir(parents=True)
        self.res.write_text('stale')
        self.gradle = app / 'build.gradle.kts'
        self.gradle.write_text('signingConfig = signingConfigs.getByName("debug")')
        self.manifest = app / 'src/main/AndroidManifest.xml'
        self.manifest.write_text('android:label="LevaGo"')
        self.config = {'project_info': {'project_number': '123', 'project_id': 'leva-go-12345'},
                       'client': [client(PACKAGE, '123abc')]}

    def prepare(self, mode, config):
        return subprocess.run([sys.executable, TOOL, mode], cwd=self.path, text=True,
                              capture_output=True, env={**os.environ, 'GOOGLE_SERVICES_JSON': config})

    def test_principal(self):
        self.config['client'].insert(0, client('mz.levago.levago', 'old'))
        result = self.prepare('nova', json.dumps(self.config))
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('applicationIdSuffix = ".nova"', self.gradle.read_text())
        self.assertEqual(self.manifest.read_text(), 'android:label="LevaGo"')
        self.assertEqual({e.get('name'): e.text for e in parse(self.res).getroot()}, {
            'google_app_id': '1:123:android:123abc', 'google_api_key': 'example',
            'gcm_defaultSenderId': '123', 'project_id': 'leva-go-12345'})

    def test_ficheiro_local(self):
        (self.path / 'google-services.json').write_text(json.dumps(self.config))
        self.assertEqual(self.prepare('nova', '').returncode, 0)
        self.assertTrue(self.res.is_file())

    def test_teste(self):
        self.assertEqual(self.prepare('teste', json.dumps(self.config)).returncode, 0)
        self.assertEqual(self.manifest.read_text(), 'android:label="LevaGo Teste"')
        self.assertFalse(self.res.exists())

    def test_antiga(self):
        self.assertEqual(self.prepare('oficial', json.dumps(self.config)).returncode, 0)
        self.assertEqual(self.manifest.read_text(), 'android:label="LevaGo"')
        self.assertFalse(self.res.exists())

    def test_sem_configuracao(self):
        self.assertEqual(self.prepare('nova', '').returncode, 0)
        self.assertFalse(self.res.exists())

    def test_outro_pacote(self):
        self.config['client'] = [client('mz.levago.levago.teste', 'def')]
        self.assertNotEqual(self.prepare('nova', json.dumps(self.config)).returncode, 0)
        self.assertFalse(self.res.exists())

    def test_outro_projecto(self):
        self.config['project_info']['project_id'] = 'other'
        self.assertNotEqual(self.prepare('nova', json.dumps(self.config)).returncode, 0)
        self.assertFalse(self.res.exists())

    def test_recusa_conta_de_servico(self):
        self.config['private_key'] = 'sensitive'
        result = self.prepare('nova', json.dumps(self.config))
        self.assertNotEqual(result.returncode, 0)
        self.assertNotIn('sensitive', result.stdout + result.stderr)
        self.assertFalse(self.res.exists())


if __name__ == '__main__':
    unittest.main()
