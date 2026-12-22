"""Configura os Secrets de distribuição a partir da cópia local do proprietário."""
import argparse
import base64
import getpass
import hashlib
import os
from pathlib import Path
import secrets
import subprocess
import sys
import tempfile

REPO = 'thomasshelbykun-source/Leva-Go-2.0'
CERT = Path(__file__).with_name('release_cert.sha256').read_text().strip()


def preparar(ficheiro, alias, senha, senha_chave):
    # Exportar só a entrada necessária com senha nova. Nunca enviar as senhas do proprietário.
    with tempfile.TemporaryDirectory() as pasta:
        copia = Path(pasta) / 'distribuicao.p12'
        nova = secrets.token_hex(32)
        env = dict(os.environ, LEVAGO_ORIGEM=senha, LEVAGO_CHAVE=senha_chave, LEVAGO_DESTINO=nova)
        subprocess.run([
            'keytool', '-importkeystore', '-noprompt', '-srckeystore', str(ficheiro),
            '-srcalias', alias, '-srcstorepass:env', 'LEVAGO_ORIGEM', '-srckeypass:env', 'LEVAGO_CHAVE',
            '-destkeystore', str(copia), '-deststoretype', 'PKCS12', '-destalias', 'levago',
            '-deststorepass:env', 'LEVAGO_DESTINO', '-destkeypass:env', 'LEVAGO_DESTINO',
        ], env=env, check=True, stdout=subprocess.DEVNULL)
        args = ['-keystore', str(copia), '-alias', 'levago', '-storepass:env', 'LEVAGO_DESTINO']
        cert = subprocess.check_output(['keytool', '-exportcert', *args], env=env)
        if hashlib.sha256(cert).hexdigest() != CERT:
            raise ValueError('Esta chave não corresponde à versão oficial 2.0.29.')
        # Uma cópia que contenha apenas o certificado público não consegue assinar.
        subprocess.run(['keytool', '-certreq', *args], env=env, check=True, stdout=subprocess.DEVNULL)
        dados = base64.b64encode(copia.read_bytes())
        if len(dados) > 48 * 1024:
            raise ValueError('A cópia excede o limite de 48 KB dos Secrets.')
        return {
            'ANDROID_KEY_ALIAS': b'levago',
            'ANDROID_KEY_PASSWORD': nova.encode(),
            'ANDROID_KEYSTORE_PASSWORD': nova.encode(),
            'ANDROID_KEYSTORE_BASE64': dados,
        }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('ficheiro', type=Path)
    parser.add_argument('alias')
    parser.add_argument('--verificar', action='store_true', help='Verificar a chave sem contactar o GitHub')
    args = parser.parse_args()
    if not args.ficheiro.is_file() or not sys.stdin.isatty():
        raise SystemExit('Use um terminal interactivo e indique o ficheiro da chave original.')
    senha = getpass.getpass('Palavra-passe do ficheiro: ')
    chave = getpass.getpass('Palavra-passe da chave (Enter se for a mesma): ') or senha
    valores = preparar(args.ficheiro, args.alias, senha, chave)
    print('Confirmada a assinatura oficial da LevaGo 2.0.29.')
    if args.verificar:
        return
    env = dict(os.environ, GH_HOST='github.com')
    subprocess.run(['gh', 'api', '--silent', f'repos/{REPO}/actions/secrets/public-key'], check=True, env=env)
    print(f'Os quatro Secrets Android de github.com/{REPO} serão configurados ou substituídos.')
    if input('Escreva CONFIGURAR para continuar: ').strip() != 'CONFIGURAR':
        raise SystemExit('Cancelado. Nenhum Secret foi alterado.')
    for nome, valor in valores.items():
        subprocess.run(['gh', 'secret', 'set', nome, '--repo', REPO], input=valor, check=True, env=env)
        print(f'Configurado {nome}.')
    print('Configuração concluída. Execute APK Android no ramo main.')


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        raise SystemExit(f'Configuração interrompida. {error}') from None
