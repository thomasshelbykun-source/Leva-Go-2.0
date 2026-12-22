"""Testes locais. Criam apenas chaves descartáveis e nunca contactam o GitHub."""
import base64
import hashlib
import os
from pathlib import Path
import secrets
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import configurar_assinatura as assinatura


class Assinatura(unittest.TestCase):
    def test_isola_a_chave_e_recusa_outro_certificado(self):
        with tempfile.TemporaryDirectory() as pasta:
            caminho = Path(pasta) / 'origem.jks'
            senha, chave = secrets.token_hex(12), secrets.token_hex(12)
            env = dict(os.environ, SENHA=senha, CHAVE=chave)
            args = ['-keystore', str(caminho), '-storepass:env', 'SENHA']
            for alias in ['loja', 'outra']:
                subprocess.run(['keytool', '-genkeypair', *args, '-storetype', 'JKS', '-alias', alias,
                                '-keypass:env', 'CHAVE', '-keyalg', 'RSA', '-keysize', '2048',
                                '-validity', '2', '-dname', 'CN=Teste'], check=True, env=env, capture_output=True)
            original = caminho.read_bytes()
            with self.assertRaises(ValueError):
                assinatura.preparar(caminho, 'loja', senha, chave)
            cert = subprocess.check_output(['keytool', '-exportcert', *args, '-alias', 'loja'], env=env)
            with patch.object(assinatura, 'CERT', hashlib.sha256(cert).hexdigest()):
                copia = assinatura.preparar(caminho, 'loja', senha, chave)
            self.assertEqual(original, caminho.read_bytes())
            self.assertNotIn(copia['ANDROID_KEYSTORE_PASSWORD'], (senha.encode(), chave.encode()))
            destino = Path(pasta) / 'copia.p12'
            destino.write_bytes(base64.b64decode(copia['ANDROID_KEYSTORE_BASE64']))
            env['SENHA'] = copia['ANDROID_KEYSTORE_PASSWORD'].decode()
            args = ['-keystore', str(destino), '-storepass:env', 'SENHA']
            self.assertEqual(cert, subprocess.check_output(['keytool', '-exportcert', *args,
                             '-alias', copia['ANDROID_KEY_ALIAS'].decode()], env=env))
            outra = subprocess.run(['keytool', '-exportcert', *args, '-alias', 'outra'],
                                   env=env, capture_output=True)
            self.assertNotEqual(outra.returncode, 0)


if __name__ == '__main__':
    unittest.main()
