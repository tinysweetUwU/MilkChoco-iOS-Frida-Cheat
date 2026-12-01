from __future__ import annotations

import os
import shutil
import socket
import sys
import threading
import time
import traceback
import urllib.request
from pathlib import Path

APP_TITLE = "Milk Choco iOS Cheat"
PREFERRED_PORT = 8777
APP_USER_MODEL_ID = "Tinysweet.MilkChocoIOSCheat"
_WINDOW_ICON_HANDLE = None


def resource_root() -> Path:
    if getattr(sys, "frozen", False):
        return Path(getattr(sys, "_MEIPASS", Path(sys.executable).parent)).resolve()
    return Path(__file__).resolve().parent


def app_data_root() -> Path:
    base = os.environ.get("LOCALAPPDATA")
    if base:
        root = Path(base)
    else:
        root = Path.home() / "AppData" / "Local"
    path = root / "Milk Choco iOS Cheat"
    path.mkdir(parents=True, exist_ok=True)
    return path


def choose_port(preferred: int = PREFERRED_PORT) -> int:
    for port in (preferred, 0):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
            try:
                sock.bind(("127.0.0.1", port))
                return int(sock.getsockname()[1])
            except OSError:
                continue
    raise RuntimeError("Cannot reserve a local port for the desktop panel.")


def show_error(message: str) -> None:
    try:
        import ctypes
        ctypes.windll.user32.MessageBoxW(None, message, APP_TITLE, 0x10)
    except Exception:
        pass



def set_windows_app_identity() -> None:
    if os.name != "nt":
        return
    try:
        import ctypes
        ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID(APP_USER_MODEL_ID)
    except Exception as exc:
        print(f"[icon] AppUserModelID unavailable: {exc}")


def apply_windows_window_icon(icon_path: Path, title: str = APP_TITLE) -> None:
    global _WINDOW_ICON_HANDLE
    if os.name != "nt" or not icon_path.is_file():
        return
    try:
        import ctypes
        user32 = ctypes.WinDLL("user32", use_last_error=True)
        load_image = user32.LoadImageW
        load_image.argtypes = [ctypes.c_void_p, ctypes.c_wchar_p, ctypes.c_uint,
                               ctypes.c_int, ctypes.c_int, ctypes.c_uint]
        load_image.restype = ctypes.c_void_p
        find_window = user32.FindWindowW
        find_window.argtypes = [ctypes.c_wchar_p, ctypes.c_wchar_p]
        find_window.restype = ctypes.c_void_p
        send_message = user32.SendMessageW
        send_message.argtypes = [ctypes.c_void_p, ctypes.c_uint,
                                 ctypes.c_size_t, ctypes.c_ssize_t]
        send_message.restype = ctypes.c_ssize_t
        destroy_icon = user32.DestroyIcon
        destroy_icon.argtypes = [ctypes.c_void_p]
        icon_handle = load_image(None, str(icon_path), 1, 0, 0, 0x0010 | 0x0040)
        if not icon_handle:
            raise ctypes.WinError(ctypes.get_last_error())

        hwnd = None
        deadline = time.monotonic() + 15.0
        while time.monotonic() < deadline:
            found = find_window(None, title)
            if found:
                hwnd = found
                break
            time.sleep(0.15)

        if hwnd:
            send_message(hwnd, 0x0080, 1, icon_handle)
            send_message(hwnd, 0x0080, 0, icon_handle)
            _WINDOW_ICON_HANDLE = icon_handle
            print("[icon] Native window icon applied.")
        else:
            destroy_icon(icon_handle)
            print("[icon] Native window not found before timeout; EXE icon remains embedded.")
    except Exception as exc:
        print(f"[icon] Could not apply title-bar icon: {exc}")


def wait_for_server(url: str, timeout: float = 12.0) -> bool:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=0.5) as response:
                return response.status == 200
        except Exception:
            time.sleep(0.12)
    return False


def main() -> int:
    root = resource_root()
    set_windows_app_identity()
    data_root = app_data_root()
    log_path = data_root / "desktop.log"
    log_file = open(log_path, "a", encoding="utf-8", buffering=1)
    sys.stdout = log_file
    sys.stderr = log_file
    print(f"\n[{time.strftime('%Y-%m-%d %H:%M:%S')}] Starting {APP_TITLE}")

    if not (root / "tools" / "panel.py").exists() or not (root / "scripts" / "_agent.js").exists():
        show_error("Application files are incomplete. Rebuild the Windows app from the full project folder.")
        return 2

    port = choose_port()
    os.environ["ESP_WEB_PORT"] = str(port)
    os.environ.setdefault("PYTHONUTF8", "1")
    sys.path.insert(0, str(root))

    try:
        import tools.panel as panel
        import webview
        from http.server import ThreadingHTTPServer

        panel.ROOT = str(root)
        panel.AGENT = str(root / "scripts" / "_agent.js")
        panel.WEB_PORT = port
        panel.SETTINGS_FILE = str(data_root / "esp_settings.json")
        if not Path(panel.SETTINGS_FILE).exists():
            default_settings = root / "esp_settings.json"
            if default_settings.exists():
                shutil.copy2(default_settings, panel.SETTINGS_FILE)
        panel.load_settings()

        if getattr(sys, "frozen", False):
            panel.build = lambda: None

        server = ThreadingHTTPServer(("127.0.0.1", port), panel.H)
        server.daemon_threads = True
        server_thread = threading.Thread(target=server.serve_forever, name="local-panel", daemon=True)
        server_thread.start()

        url = f"http://127.0.0.1:{port}/"
        if not wait_for_server(url):
            raise RuntimeError("The local control panel did not start. See desktop.log for details.")

        window = webview.create_window(
            APP_TITLE,
            url,
            width=1360,
            height=900,
            min_size=(980, 640),
            resizable=True,
            background_color="#0b1018",
        )
        icon_path = root / "assets" / "mcoioscheat.ico"
        icon_worker = threading.Thread(
            target=apply_windows_window_icon,
            args=(icon_path, APP_TITLE),
            name="window-icon",
            daemon=True,
        )
        icon_worker.start()
        try:
            webview.start(gui="edgechromium", debug=False)
        finally:
            try:
                if getattr(panel, "_script", None) is not None:
                    panel._script.unload()
            except Exception:
                pass
            try:
                if getattr(panel, "_session", None) is not None:
                    panel._session.detach()
            except Exception:
                pass
            server.shutdown()
            server.server_close()
            print("Desktop app closed.")
        return 0

    except Exception as exc:
        details = traceback.format_exc()
        print(details)
        message = (
            f"Could not start {APP_TITLE}.\n\n{exc}\n\n"
            f"Log file:\n{log_path}\n\n"
            "On Windows, install the Microsoft Edge WebView2 Runtime and try again."
        )
        show_error(message)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
