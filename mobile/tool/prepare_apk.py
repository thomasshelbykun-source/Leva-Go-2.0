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

# Dados públicos da aplicação Android. A chave privada do servidor nunca entra no APK.
import json
import os
from xml.etree.ElementTree import Element, SubElement, ElementTree

config = os.environ.get('GOOGLE_SERVICES_JSON')
if config:
    data = json.loads(config)
    package = 'mz.levago.levago' + ('.' + sys.argv[1] if sys.argv[1] != 'oficial' else '')
    client = next((c for c in data['client'] if c['client_info']['android_client_info']['package_name'] == package), None)
    if not client:
        raise SystemExit(f'Falta o registo Firebase para {package}')
    resources = Element('resources')
    for name, value in {
        'google_app_id': client['client_info']['mobilesdk_app_id'],
        'google_api_key': client['api_key'][0]['current_key'],
        'gcm_defaultSenderId': data['project_info']['project_number'],
        'project_id': data['project_info']['project_id'],
    }.items():
        SubElement(resources, 'string', name=name, translatable='false').text = str(value)
    ElementTree(resources).write('android/app/src/main/res/values/firebase.xml', encoding='utf-8')
else:
    print('Sem configuração do Firebase. Activos os avisos na aplicação e a sincronização periódica.')
