"""Desactivar a assinatura do modelo Flutter antes de compilar o binário para distribuição."""
from pathlib import Path

gradle = Path("android/app/build.gradle.kts")
source = gradle.read_text()
default_signing = 'signingConfig = signingConfigs.getByName("debug")'
if source.count(default_signing) != 1:
    raise SystemExit("O modelo Android do Flutter mudou. Verifica a configuração de assinatura.")
gradle.write_text(source.replace(default_signing, "signingConfig = null"))
