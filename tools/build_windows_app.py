from __future__ import annotations

import ctypes
import itertools
import shutil
import subprocess
import sys
import threading
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
VENV = ROOT / ".build-venv"
VENV_PY = VENV / "Scripts" / "python.exe"
LOG_DIR = ROOT / "build"
APP_EXE = ROOT / "dist" / "Milk Choco iOS Cheat.exe"


class C:
    reset = "\x1b[0m"
    bold = "\x1b[1m"
    dim = "\x1b[2m"
    cyan = "\x1b[96m"
    blue = "\x1b[94m"
    purple = "\x1b[95m"
    green = "\x1b[92m"
    yellow = "\x1b[93m"
    red = "\x1b[91m"
    white = "\x1b[97m"


class BuildError(Exception):
    pass


def enable_ansi() -> None:
    if sys.platform != "win32":
        return
    try:
        kernel32 = ctypes.windll.kernel32
        handle = kernel32.GetStdHandle(-11)
        mode = ctypes.c_uint32()
        if kernel32.GetConsoleMode(handle, ctypes.byref(mode)):
            kernel32.SetConsoleMode(handle, mode.value | 0x0004)
    except Exception:
        pass


def paint(text: str, *codes: str) -> str:
    return "".join(codes) + text + C.reset


def header() -> None:
    width = 62
    edge = paint("+" + "=" * width + "+", C.blue)
    print(edge, flush=True)
    for text, color in (
        ("  MILK CHOCO IOS CHEAT  ::  WINDOWS APP BUILDER", C.cyan),
        ("  build pipeline  /  pyinstaller  /  webview2", C.dim),
    ):
        body = paint(text.ljust(width), color, C.bold)
        print(paint("|", C.blue) + body + paint("|", C.blue), flush=True)
    print(edge, flush=True)
    print(flush=True)


def step(index: int, total: int, label: str, detail: str = "") -> None:
    tag = paint(f"[{index}/{total}]", C.purple, C.bold)
    dots = "." * max(3, 46 - len(label))
    suffix = f" {detail}" if detail else ""
    print(f"  {tag} {label} {C.dim}{dots}{C.reset}{suffix}", flush=True)


def ok(message: str) -> None:
    print(f"  {paint('v', C.green, C.bold)} {message}", flush=True)


def note(message: str) -> None:
    print(f"  {paint('i', C.cyan)} {message}", flush=True)


def warn(message: str) -> None:
    print(f"  {paint('!', C.yellow, C.bold)} {message}", flush=True)


def box(title: str, rows: list[str], color: str) -> None:
    inner = max([len(title) + 2] + [len(r) + 2 for r in rows])
    edge = paint("+" + "-" * inner + "+", color)
    print(edge, flush=True)
    print(paint("| " + title.ljust(inner - 2) + " |", color, C.bold), flush=True)
    for row in rows:
        print(paint("| ", color) + row.ljust(inner - 2) + paint(" |", color), flush=True)
    print(edge, flush=True)


def run(cmd: list[object], label: str, log_name: str) -> list[str]:
    log_path = LOG_DIR / log_name
    LOG_DIR.mkdir(parents=True, exist_ok=True)
    log_path.write_text("", encoding="utf-8", errors="replace")

    args = [str(part) for part in cmd]
    lines: list[str] = []
    proc = subprocess.Popen(
        args,
        cwd=ROOT,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        encoding="utf-8",
        errors="replace",
        bufsize=1,
    )

    def drain() -> None:
        assert proc.stdout is not None
        for raw in proc.stdout:
            text = raw.rstrip("\r\n")
            lines.append(text)
            with log_path.open("a", encoding="utf-8", errors="replace") as handle:
                handle.write(raw)

    reader = threading.Thread(target=drain, daemon=True)
    reader.start()

    spinner = itertools.cycle(("|", "/", "-", "\\"))
    interactive = sys.stdout.isatty()
    started = time.monotonic()
    while proc.poll() is None:
        if interactive:
            elapsed = time.monotonic() - started
            sys.stdout.write(f"\r  {paint(next(spinner), C.cyan)} {label} {C.dim}{elapsed:5.1f}s{C.reset}   ")
            sys.stdout.flush()
        time.sleep(0.12)
    reader.join()
    if interactive:
        sys.stdout.write("\r" + " " * 80 + "\r")
        sys.stdout.flush()

    if proc.returncode != 0:
        errors = [line for line in lines if "ERROR" in line.upper() or line.startswith("Traceback")]
        excerpt = (errors or lines)[-8:]
        print(f"  {paint('x', C.red, C.bold)} {label} failed", flush=True)
        for line in excerpt:
            print(f"      {C.dim}{line[:170]}{C.reset}", flush=True)
        note(f"log: {log_path.relative_to(ROOT)}")
        raise BuildError(f"{label} exited with code {proc.returncode}")

    ok(f"{label} done")
    return lines


def capture(cmd: list[object]) -> str:
    result = subprocess.run(
        [str(part) for part in cmd],
        cwd=ROOT,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    if result.returncode != 0:
        raise BuildError(result.stdout.strip() or "command failed")
    return result.stdout.strip()


def find_python() -> tuple[list[str], str]:
    candidates: list[tuple[list[str], str]] = []
    if shutil.which("py"):
        candidates += [
            (["py", "-3.12"], "3.12"),
            (["py", "-3.11"], "3.11"),
            (["py", "-3"], "3"),
        ]
    if shutil.which("python"):
        candidates.append((["python"], "python"))

    for cmd, label in candidates:
        try:
            result = subprocess.run(
                cmd + ["--version"],
                cwd=ROOT,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                timeout=15,
            )
        except Exception:
            continue
        if result.returncode == 0:
            return cmd, label
    raise BuildError("Python launcher not found. Install Python 3.11 or 3.12 from python.org.")


def main() -> int:
    enable_ansi()
    header()

    try:
        base, py_label = find_python()

        step(1, 4, "Build environment", f"Python {py_label}")
        if VENV_PY.exists():
            note("reusing .build-venv")
        else:
            run(base + ["-m", "venv", str(VENV)], "Creating virtual environment", "venv.log")

        step(2, 4, "Dependencies", "frida / pywebview / pyinstaller")
        run([VENV_PY, "-m", "pip", "install", "--upgrade", "pip", "--disable-pip-version-check", "--quiet"], "Upgrading pip", "pip-upgrade.log")
        run([VENV_PY, "-m", "pip", "install", "--disable-pip-version-check", "--quiet", "-r", "requirements-desktop.txt"], "Installing packages", "pip-install.log")

        step(3, 4, "Module check", "import smoke test")
        probe = (
            "import frida, webview; "
            "from importlib.metadata import version; "
            "print('Frida ' + frida.__version__); "
            "print('pywebview ' + version('pywebview'))"
        )
        for line in capture([VENV_PY, "-c", probe]).splitlines():
            note(line)

        assets = (
            ROOT / "assets" / "mcoioscheat.ico",
            ROOT / "assets" / "mcoioscheat-mark.png",
            ROOT / "assets" / "mcoioscheat-logo.png",
        )
        missing = [p.relative_to(ROOT).as_posix() for p in assets if not p.exists()]
        if missing:
            raise BuildError("missing assets: " + ", ".join(missing))
        note("assets ok")

        step(4, 4, "Packaging", "PyInstaller single-file build")
        pyinstaller_cmd = [
            VENV_PY,
            "-m",
            "PyInstaller",
            "--clean",
            "--noconfirm",
            "--log-level",
            "WARN",
            str(ROOT / "MilkChocoIOSCheat.spec"),
        ]
        try:
            lines = run(pyinstaller_cmd, "Packaging app", "pyinstaller.log")
        except BuildError:
            log_text = (LOG_DIR / "pyinstaller.log").read_text(encoding="utf-8", errors="replace")
            if not any(token in log_text for token in ("PermissionError", "WinError 5", "WinError 32")):
                raise
            warn("dist folder was locked; retrying once")
            time.sleep(0.8)
            lines = run(pyinstaller_cmd, "Packaging app retry", "pyinstaller-retry.log")
        noise = (
            "webview.platforms.android",
            'Hidden import "_frida" not found',
            "pycparser.lextab",
            "pycparser.yacctab",
            "setuptools-vendored copy",
        )
        real_warnings = [
            line for line in lines
            if "WARNING" in line.upper() and not any(item in line for item in noise)
        ]
        if real_warnings:
            warn(f"{len(real_warnings)} PyInstaller warning(s); see build/pyinstaller.log")

        if not APP_EXE.exists():
            raise BuildError("PyInstaller finished without producing the EXE")
        note(f"exe: {APP_EXE.relative_to(ROOT)}")

        print(flush=True)
        box(
            "BUILD READY",
            [
                APP_EXE.relative_to(ROOT).as_posix(),
                "WebView2 Runtime must be installed.",
            ],
            C.green,
        )
        return 0

    except BuildError as exc:
        print(flush=True)
        box("BUILD FAILED", [str(exc), "Check the highlighted log above."], C.red)
        return 1
    except KeyboardInterrupt:
        print(flush=True)
        box("BUILD STOPPED", ["Interrupted by user."], C.yellow)
        return 130


if __name__ == "__main__":
    raise SystemExit(main())
