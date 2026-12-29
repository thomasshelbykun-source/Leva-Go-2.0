"""Check an unsigned LevaGo 2.0 bundle against its bundletool base manifest."""
import re
import sys
from xml.etree import ElementTree
from zipfile import ZipFile

ANDROID = "{http://schemas.android.com/apk/res/android}"
PACKAGE = "mz.levago.levago.nova"


def require(condition, message):
    if not condition:
        raise ValueError(message)


def check(archive, manifest, code):
    require(39 < code <= 2100000000, "Código inválido ou já distribuído")
    root = ElementTree.parse(manifest).getroot()
    require(root.get("package") == PACKAGE, "Identificador de outra edição")
    require(root.get(ANDROID + "versionCode") == str(code), "Código divergente")
    require(root.get(ANDROID + "versionName") == f"2.0.{code}", "Versão divergente")
    sdk = root.find("uses-sdk")
    require(sdk is not None and int(sdk.get(ANDROID + "targetSdkVersion", 0)) >= 36,
            "Nível de API inferior ao da versão publicada")
    app = root.find("application")
    require(app is not None and app.get(ANDROID + "debuggable", "false") == "false",
            "Não distribuir em modo de depuração")
    permissions = {p.get(ANDROID + "name") for p in root if p.tag.startswith("uses-permission")}
    allowed = {"android.permission." + key for key in (
        "INTERNET", "ACCESS_NETWORK_STATE", "ACCESS_COARSE_LOCATION", "ACCESS_FINE_LOCATION")}
    require(allowed <= permissions, "Faltam permissões da versão de referência")
    # Canal de avisos e tarefas de recuperação de rede (FCM e WorkManager).
    allowed.update({"android.permission." + key for key in (
        "POST_NOTIFICATIONS", "WAKE_LOCK", "RECEIVE_BOOT_COMPLETED", "FOREGROUND_SERVICE")})
    allowed.add("com.google.android.c2dm.permission.RECEIVE")
    allowed.add(PACKAGE + ".DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION")
    require(permissions <= allowed, f"Rever novas permissões: {permissions - allowed}")
    with ZipFile(archive) as bundle:
        names = set(bundle.namelist())
        require(not any(re.match(r"^META-INF/[^/]+[.](SF|RSA|DSA|EC)$", n, re.I) for n in names),
                "O pacote não devia estar assinado")
        for abi in ("arm64-v8a", "armeabi-v7a", "x86_64"):
            for lib in ("libapp.so", "libflutter.so"):
                require(f"base/lib/{abi}/{lib}" in names, f"Falta {lib} para {abi}")
    print(f"OK · {PACKAGE} · 2.0.{code}")


if __name__ == "__main__":
    check(sys.argv[1], sys.argv[2], int(sys.argv[3]))
