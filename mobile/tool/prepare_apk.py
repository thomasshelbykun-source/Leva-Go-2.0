"""Compila sem credenciais. Só o passo isolado de assinatura necessita da chave."""
import json
import os
from pathlib import Path
import sys
from xml.etree.ElementTree import Element, SubElement, ElementTree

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

# Só a LevaGo 2.0 recebe o registo do Firebase. Limpar recursos de builds anteriores.
target = Path('android/app/src/main/res/values/firebase.xml')
keep = target.parent.parent / 'raw/levago_firebase_keep.xml'
target.unlink(missing_ok=True)
keep.unlink(missing_ok=True)
if sys.argv[1] != 'nova':
    sys.exit(0)

config = os.environ.get('GOOGLE_SERVICES_JSON')
local = Path('google-services.json')
if not config and local.is_file():
    config = local.read_text(encoding='utf-8')
if not config:
    print('Sem Firebase. Apenas validação local e sincronização periódica.')
    sys.exit(0)

package = 'mz.levago.levago.nova'
try:
    data = json.loads(config)
    if 'private_key' in data or data['project_info']['project_id'] != 'leva-go-12345':
        raise ValueError()
    client = next(c for c in data['client']
                  if c['client_info']['android_client_info']['package_name'] == package)
    values = {
        'google_app_id': client['client_info']['mobilesdk_app_id'],
        'google_api_key': client['api_key'][0]['current_key'],
        'gcm_defaultSenderId': data['project_info']['project_number'],
        'project_id': data['project_info']['project_id'],
    }
    if not all(isinstance(value, str) and value.strip() for value in values.values()):
        raise ValueError()
    if not values['google_app_id'].startswith(f"1:{values['gcm_defaultSenderId']}:android:"):
        raise ValueError()
except (ValueError, KeyError, TypeError, IndexError, StopIteration):
    raise SystemExit(f'Use o google-services.json do projecto leva-go-12345 para {package}.') from None

resources = Element('resources')
for name, value in values.items():
    SubElement(resources, 'string', name=name, translatable='false').text = value
target.parent.mkdir(parents=True, exist_ok=True)
ElementTree(resources).write(target, encoding='utf-8')
# O Firebase procura estes nomes em tempo de execução. Conservar os recursos no modo release.
keep.parent.mkdir(parents=True, exist_ok=True)
ElementTree(Element('resources', {
    'xmlns:tools': 'http://schemas.android.com/tools',
    'tools:keep': ','.join('@string/' + name for name in values),
})).write(keep, encoding='utf-8')
print('Firebase configurado para a LevaGo 2.0.')
