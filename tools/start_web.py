from __future__ import annotations

import argparse
import json
import os
import re
import shlex
import socket
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
import urllib.request
from pathlib import Path

try:
    import paramiko
except Exception as exc:  
    print(f"paramiko missing: {exc}", file=sys.stderr)
    raise

ROOT = Path(__file__).resolve().parents[1]
SSH_PORT = int(os.environ.get("TS_PORT", "2223"))
USER = os.environ.get("TS_USER", "mobile")
PASS = os.environ.get("TS_PASS", "")
FRIDA_PORT = int(os.environ.get("FRIDA_PORT", "27044"))
PANEL_PORT = int(os.environ.get("WEB_PORT", "8777"))
FRIDA_BIN = os.environ.get("TS_FRIDA_BIN", "/usr/sbin/frida-server")
LABEL = "re.frida.server"
DOMAIN = "user/501"

RESET = "\033[0m"
BOLD = "\033[1m"
DIM = "\033[2m"
CYAN = "\033[36m"
YELLOW = "\033[33m"
RED = "\033[31m"
MAGENTA = "\033[95m"
BLUE = "\033[94m"



def local_subnet() -> str:
    try:
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        sock.connect(("8.8.8.8", 80))
        ip = sock.getsockname()[0]
        sock.close()
        return ".".join(ip.split(".")[:3])
    except Exception:
        return "192.168.100"


def discover_host() -> str:
    override = os.environ.get("TS_HOST")
    if override:
        return override
    subnets: list[str] = []
    for net in (local_subnet(), "192.168.100", "192.168.1", "192.168.0", "10.0.0", "172.16.0"):
        if net and net not in subnets:
            subnets.append(net)

    def open_port(ip: str, port: int, timeout: float) -> bool:
        try:
            with socket.create_connection((ip, port), timeout=timeout):
                return True
        except OSError:
            return False

    def probe(ip: str) -> tuple[int, str] | None:
        if open_port(ip, FRIDA_PORT, 0.35):
            return (2, ip)
        if open_port(ip, SSH_PORT, 0.25) or open_port(ip, 22, 0.25):
            return (1, ip)
        return None

    hosts = [f"{net}.{i}" for net in subnets for i in range(1, 255)]
    best: tuple[int, str] | None = None
    with ThreadPoolExecutor(max_workers=256) as executor:
        for result in executor.map(probe, hosts):
            if result and (best is None or result[0] > best[0]):
                best = result
    return best[1] if best else ""

HOST = discover_host()


def enable_vt() -> None:
    if os.name == "nt":
        try:
            import ctypes

            kernel32 = ctypes.windll.kernel32
            kernel32.SetConsoleMode(kernel32.GetStdHandle(-11), 7)
            kernel32.SetConsoleTitleW("Milk Choco iOS - Live Log")
        except Exception:
            pass
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass


def c(text: str, colour: str) -> str:
    return f"{colour}{text}{RESET}"


def header() -> None:
    print()
    print(c("╔══════════════════════════════════════════════════════╗", BOLD + CYAN))
    print(c("║", BOLD + CYAN), c("MILK CHOCO iOS", BOLD), "·", c("WEB PANEL", BOLD + MAGENTA),
          " " * 25, c("║", BOLD + CYAN))
    print(c("╚══════════════════════════════════════════════════════╝", BOLD + CYAN))
    auth = "env" if os.environ.get("TS_PASS") else "missing"
    print("  " + c(f"device {HOST}:{SSH_PORT}  ·  frida {FRIDA_PORT}  ·  panel {PANEL_PORT}  ·  auth {auth}", DIM))


def step(n: str, title: str, state: str) -> None:
    print(f"  {c('[' + n + ']', BOLD + MAGENTA)} {c(title, BOLD)} {c(state, DIM)}")


def ok(msg: str) -> None:
    print(f"  {c('[OK]', BOLD + BLUE)}   {msg}")


def info(msg: str) -> None:
    print(f"  {c('[..]', BOLD + CYAN)}   {msg}")


def warn(msg: str) -> None:
    print(f"  {c('[WARN]', BOLD + YELLOW)} {msg}")


def fail(msg: str) -> None:
    print(f"  {c('[FAIL]', BOLD + RED)} {msg}")


def tcp_open(host: str, port: int, timeout: float = 1.5) -> bool:
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return True
    except OSError:
        return False


def ssh_run(commands: str, *, sudo: bool = False, timeout: int = 45) -> tuple[int, str, str]:
    client = paramiko.SSHClient()
    client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    client.connect(
        HOST,
        port=SSH_PORT,
        username=USER,
        password=PASS,
        timeout=20,
        banner_timeout=20,
        auth_timeout=20,
        look_for_keys=False,
        allow_agent=False,
    )
    try:
        cmd = f"sudo -S -p '' /bin/sh -c {shlex.quote(commands)}" if sudo else commands
        stdin, stdout, stderr = client.exec_command(cmd, timeout=timeout)
        if sudo:
            stdin.write(PASS + "\n")
            stdin.flush()
        out = stdout.read().decode("utf-8", "replace")
        err = stderr.read().decode("utf-8", "replace")
        rc = stdout.channel.recv_exit_status()
        return rc, out, err
    finally:
        client.close()


def plist_path_from(launchd_dump: str) -> str | None:
    match = re.search(r"^\s*path\s*=\s*(\S+\.plist)\s*$", launchd_dump, re.M)
    return match.group(1) if match else None


def repair_launchd(path: str) -> str:
    return f"""
PL={shlex.quote(path)}
sed "s|127\\.0\\.0\\.1:[0-9]\\+|0\\.0\\.0\\.0:{FRIDA_PORT}|g" "$PL" > "$PL.new"
cat "$PL.new" > "$PL"
rm -f "$PL.new"
launchctl bootout {DOMAIN}/{LABEL} 2>/dev/null || true
sleep 1
launchctl bootstrap {DOMAIN} "$PL" 2>&1 || true
""".strip()


def ensure_frida() -> bool:
    step("1/2", "Frida server", f"check {HOST}:{FRIDA_PORT}")

    if tcp_open(HOST, FRIDA_PORT):
        ok(f"frida-server đang nghe trên {c(f'0.0.0.0:{FRIDA_PORT}', BLUE)}")
    else:
        if not PASS:
            warn(f"chưa có cổng {FRIDA_PORT} và TS_PASS chưa set, bỏ qua sửa frida-server")
            warn("set TS_PASS nếu cần launcher tự khởi động frida-server")
            return True
        warn(f"chưa có cổng {FRIDA_PORT}, đang hỏi launchd trên iPhone")
        _, out, _ = ssh_run(f"launchctl print {DOMAIN}/{LABEL} 2>&1 | head -40")
        path = plist_path_from(out)
        rc = 1

        if f"0.0.0.0:{FRIDA_PORT}" in out:
            info("launchd đã đúng cổng, đang kickstart lại job")
            rc, _, _ = ssh_run(f"launchctl kickstart -k {DOMAIN}/{LABEL} 2>&1 || true", sudo=True)
        elif "state = running" in out and path:
            info("launchd đang chạy cổng cũ, đang sửa plist")
            rc, _, _ = ssh_run(repair_launchd(path), sudo=True)
        else:
            info("không thấy launchd dùng được, đang start trực tiếp")
            rc, _, _ = ssh_run(
                f"killall -9 frida-server 2>/dev/null || true; "
                f"nohup {FRIDA_BIN} -l 0.0.0.0:{FRIDA_PORT} >/tmp/frida.log 2>&1 &",
                sudo=True,
            )

        if rc not in (0, None):
            warn("lệnh khởi động trả mã khác 0, vẫn thử chờ cổng")

        for _ in range(16):
            if tcp_open(HOST, FRIDA_PORT, 0.6):
                ok(f"frida-server lên lại trên {c(f'0.0.0.0:{FRIDA_PORT}', BLUE)}")
                break
            time.sleep(0.5)
        else:
            fail(f"không nghe được {FRIDA_PORT} sau khi khởi động")
            _, log, _ = ssh_run("tail -20 /tmp/frida.log 2>/dev/null || true")
            if log.strip():
                print(c("  " + log.strip().replace("\n", "\n  "), RED))
            return False

    version = "unknown"
    if PASS:
        _, ver_out, _ = ssh_run(f"{FRIDA_BIN} --version 2>&1 | tail -1")
        version = ver_out.strip().splitlines()[-1] if ver_out.strip() else "unknown"
    print("  " + c(f"version {version} · handshake sẵn sàng", DIM))
    return True


def log_colour(body: str) -> str:
    low = body.lower()
    if "[ts-bypass]" in low or "bypass active" in low:
        return BOLD + BLUE
    if "error" in low or "err" in low or "fail" in low or "violation" in low:
        return RED
    if "[speed]" in low or "[kit]" in low:
        return MAGENTA
    if "[guns]" in low or "[rename]" in low:
        return BLUE
    if "[esp-prov]" in low:
        return CYAN
    return BLUE


def print_panel_line(line: str) -> None:
    low = line.lower()
    if low.startswith("[log]") or low.startswith("[frida-error]"):
        body = line.split(" ", 1)[1] if " " in line else line
        colour = log_colour(body)
        print(f"  {c('LOG', BOLD + colour)} {c(body, colour)}", flush=True)
        return
    if "[settings]" in low:
        colour = CYAN
    elif "[esp-web]" in low or "serving" in low:
        colour = BLUE
    elif "error" in low or "err]" in low or "loi" in low or "failed" in low:
        colour = RED
    elif "[push" in low or "[cmd" in low or "warn" in low:
        colour = YELLOW
    else:
        colour = DIM
    print("  " + c(line, colour), flush=True)


def panel_ready() -> bool:
    for _ in range(40):
        try:
            with urllib.request.urlopen(
                f"http://127.0.0.1:{PANEL_PORT}/state", timeout=1
            ) as response:
                if response.status == 200:
                    return True
        except Exception:
            pass
        time.sleep(0.25)
    return False


def attach_agent() -> None:
    step("3/3", "Agent", "attach game đang chạy")
    if not panel_ready():
        fail("panel chưa sẵn, không attach")
        return
    try:
        with urllib.request.urlopen(
            f"http://127.0.0.1:{PANEL_PORT}/send?cmd=attach", timeout=60
        ) as response:
            body = response.read().decode("utf-8", "replace").strip()
        result = body
        state = {}
        try:
            with urllib.request.urlopen(
                f"http://127.0.0.1:{PANEL_PORT}/state", timeout=5
            ) as state_response:
                state = json.loads(state_response.read().decode("utf-8", "replace"))
            result = state.get("last") or body
        except Exception:
            pass
        low = result.lower()
        running = bool(state.get("running")) if isinstance(state, dict) else False
        state_pid = state.get("pid") if isinstance(state, dict) else None
        if running or state_pid or "pid" in low or low == "ok":
            ok(f"agent đã load · {result}")
            info("log mod hiện trực tiếp ở cửa sổ này")
        else:
            warn(result or "không thấy game đang chạy")
    except Exception as exc:
        fail(f"attach lỗi: {exc}")


def start_panel() -> int:
    url = f"http://127.0.0.1:{PANEL_PORT}/"
    step("2/2", "Web panel", url)

    if tcp_open("127.0.0.1", PANEL_PORT, 0.5):
        fail("panel cũ đang chiếm cổng, log đang ở cửa sổ cũ")
        info("đóng cửa sổ panel cũ rồi bấm Start-Web.bat lại")
        return 1

    panel = ROOT / "tools" / "panel.py"
    proc = subprocess.Popen(
        [sys.executable, str(panel)],
        cwd=str(ROOT),
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    ok(f"panel pid {proc.pid} đã bật")
    attach_agent()

    try:
        assert proc.stdout is not None
        for line in proc.stdout:
            print_panel_line(line.rstrip())
        return proc.wait()
    except KeyboardInterrupt:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()
        print()
        warn("panel đã tắt sạch")
        return 130


def main() -> int:
    enable_vt()
    if PASS:
        os.environ.setdefault("TS_PASS", PASS)
    parser = argparse.ArgumentParser(description="Coloured launcher for MilkChoco iOS web panel")
    parser.add_argument("--check-only", action="store_true", help="only verify/repair frida-server")
    args = parser.parse_args()

    header()
    if not ensure_frida():
        return 1
    if args.check_only:
        ok("check xong")
        return 0
    return start_panel()


if __name__ == "__main__":
    raise SystemExit(main())
