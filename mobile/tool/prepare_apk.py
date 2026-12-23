"""Compila sem credenciais. Só o passo isolado de assinatura necessita da chave."""
from pathlib import Path
import sys

if sys.argv[1:] not in (['oficial'], ['teste'], ['nova']):
    raise SystemExit('Indique oficial, teste ou nova.')
gradle = Path('android/app/build.gradle.kts')
source = gradle.read_text()
debug = 'signingConfig = signingConfigs.getByName("debug")'
if source.count(debug) != 1:
    raise SystemExit('O modelo de assinatura do Flutter mudou.')
replacement = 'signingConfig = null'
if sys.argv[1] in ('teste', 'nova'):
    suffix, title = ('teste', 'LevaGo Teste') if sys.argv[1] == 'teste' else ('nova', 'LevaGo 2.0')
    replacement += f'\n            applicationIdSuffix = ".{suffix}"'
    manifest = Path('android/app/src/main/AndroidManifest.xml')
    xml = manifest.read_text()
    label = 'android:label="LevaGo"'
    if xml.count(label) != 1:
        raise SystemExit('O nome da aplicação não foi encontrado.')
    manifest.write_text(xml.replace(label, f'android:label="{title}"'))
gradle.write_text(source.replace(debug, replacement))
