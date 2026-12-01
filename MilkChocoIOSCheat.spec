from pathlib import Path
from PyInstaller.utils.hooks import collect_all, collect_submodules

ROOT = Path(SPEC).resolve().parent

datas = [
    (str(ROOT / "scripts"), "scripts"),
    (str(ROOT / "tools"), "tools"),
    (str(ROOT / "esp_settings.json"), "."),
    (str(ROOT / "assets" / "mcoioscheat-mark.png"), "assets"),
    (str(ROOT / "assets" / "mcoioscheat-logo.png"), "assets"),
    (str(ROOT / "assets" / "mcoioscheat.ico"), "assets"),
    (str(ROOT / "assets" / "fontawesome"), "assets/fontawesome"),
]
binaries = []
hiddenimports = ["_frida", "tools.panel", "webview.platforms.edgechromium"]

for package in ("frida", "webview", "pythonnet", "clr_loader"):
    try:
        pkg_datas, pkg_binaries, pkg_hidden = collect_all(package)
        datas += pkg_datas
        binaries += pkg_binaries
        hiddenimports += pkg_hidden
    except Exception as exc:
        print(f"[spec] optional collection skipped for {package}: {exc}")

try:
    hiddenimports += collect_submodules("webview.platforms")
except Exception:
    pass

hiddenimports = sorted(set(hiddenimports))

a = Analysis(
    [str(ROOT / "desktop_app.py")],
    pathex=[str(ROOT)],
    binaries=binaries,
    datas=datas,
    hiddenimports=hiddenimports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=["tkinter", "matplotlib", "PyQt5", "PyQt6", "PySide2", "PySide6"],
    noarchive=False,
    optimize=1,
)
pyz = PYZ(a.pure)
exe = EXE(
    pyz,
    a.scripts,
    a.binaries,
    a.datas,
    [],
    name="Milk Choco iOS Cheat",
    icon=str(ROOT / "assets" / "mcoioscheat.ico"),
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    console=False,
    disable_windowed_traceback=False,
    onefile=True,
)
