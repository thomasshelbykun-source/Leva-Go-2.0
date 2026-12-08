"""Reproduz o gesto de pinça com dois dedos no APK instalado num emulador."""
import os
from pathlib import Path
import shutil
import subprocess
import sys
import time

import uiautomator2 as u2
from PIL import ImageChops, ImageStat


def content(device):
    shot = device.screenshot().convert("RGB")
    width, height = shot.size
    return shot.crop((width // 12, height // 5, 11 * width // 12, 4 * height // 5))


def difference(a, b):
    return sum(ImageStat.Stat(ImageChops.difference(a, b)).mean) / 3


def test_zoom(expect_zoom):
    device = u2.connect()
    view = device(packageName="mz.levago.levago", className="android.webkit.WebView")
    assert view.wait(timeout=60), "A WebView da LevaGo não abriu."
    # Só usa a página pública. Aguardar texto evita tomar um ecrã vazio por um teste aprovado.
    label = "anterior" if expect_zoom else "nova"
    folder = Path(os.environ.get("RUNNER_TEMP", ".")) / "ensaio-zoom"
    folder.mkdir(exist_ok=True)
    screen = folder / (label + ".png")
    deadline = time.monotonic() + 65
    while time.monotonic() < deadline:
        tree = device.dump_hierarchy()
        device.screenshot(str(screen))
        (folder / (label + ".xml")).write_text(tree)
        page_text = tree
        if shutil.which("tesseract"):
            page_text += subprocess.run(["tesseract", str(screen), "stdout"], capture_output=True, text=True).stdout
        if any(word in page_text.casefold() for word in ("criar conta", "quelimane", "mudar de", "entrar", "encomendas")):
            print("Página pública identificada.", flush=True)
            break
        if "tentar de novo" in page_text.casefold():
            retry = device(textMatches="(?i).*tentar de novo.*")
            if retry.exists:
                retry.click()
        time.sleep(2)
    else:
        print("Hierarquia da instalação de teste:", tree[:8000], flush=True)
        print("OCR da instalação de teste:", page_text[len(tree):], flush=True)
        raise RuntimeError("A página pública não apresentou o seu conteúdo no emulador.")
    for attempt in range(15):
        before = content(device)
        time.sleep(0.8)
        if difference(before, content(device)) < 1:
            break
    else:
        raise RuntimeError("A página não ficou estável antes do gesto.")
    assert view.gesture((0.44, 0.48), (0.56, 0.52), (0.12, 0.37), (0.88, 0.63), steps=45), "O Android não injectou o gesto."
    time.sleep(1)
    after = content(device)
    before.save(folder / (label + "-antes.png"))
    after.save(folder / (label + "-depois.png"))
    change = difference(before, after)
    print(f"Variação média do ecrã após a pinça (0–255): {change:.2f}", flush=True)
    if expect_zoom:
        assert change > 5, "Não se reproduziu o zoom da versão anterior neste ensaio."
    else:
        assert change < 2, "O conteúdo mudou de escala após o gesto."


if __name__ == "__main__":
    test_zoom(expect_zoom="--versao-anterior" in sys.argv)
