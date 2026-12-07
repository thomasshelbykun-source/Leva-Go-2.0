"""Liga a compilação release à chave permanente fornecida pelo GitHub Actions."""
from pathlib import Path
import os

gradle = Path('android/app/build.gradle.kts')
source = gradle.read_text()
debug = 'signingConfig = signingConfigs.getByName("debug")'
if source.count(debug) != 1 or source.count('    buildTypes {') != 1:
    raise SystemExit('O modelo do Flutter mudou. Verifica a configuração de assinatura.')
for name in ('ANDROID_KEYSTORE_PATH', 'ANDROID_KEYSTORE_PASSWORD', 'ANDROID_KEY_ALIAS', 'ANDROID_KEY_PASSWORD'):
    if not os.environ.get(name):
        raise SystemExit(f'Falta {name} para a assinatura Android.')
signing = '''    signingConfigs {
        create("release") {
            storeFile = file(System.getenv("ANDROID_KEYSTORE_PATH"))
            storePassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")
            keyAlias = System.getenv("ANDROID_KEY_ALIAS")
            keyPassword = System.getenv("ANDROID_KEY_PASSWORD")
        }
    }
'''
gradle.write_text(source.replace('    buildTypes {', signing + '    buildTypes {')
                  .replace(debug, 'signingConfig = signingConfigs.getByName("release")'))
