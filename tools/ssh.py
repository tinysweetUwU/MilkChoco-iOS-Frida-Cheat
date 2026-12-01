import os
import sys
import paramiko

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

HOST = os.environ.get("TS_HOST", "192.168.100.4")
PORT = int(os.environ.get("TS_PORT", "2223"))
USER = os.environ.get("TS_USER", "mobile")
PASS = os.environ.get("TS_PASS", "")


def run(cmd, timeout=40):
    if not PASS:
        raise RuntimeError("Chua dat TS_PASS trong bien moi truong.")
    c = paramiko.SSHClient()
    c.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    c.connect(
        HOST,
        port=PORT,
        username=USER,
        password=PASS,
        timeout=20,
        banner_timeout=20,
        auth_timeout=20,
        look_for_keys=False,
        allow_agent=False,
    )
    try:
        _stdin, stdout, stderr = c.exec_command(cmd, timeout=timeout)
        out = stdout.read().decode("utf-8", "replace")
        err = stderr.read().decode("utf-8", "replace")
        rc = stdout.channel.recv_exit_status()
    finally:
        c.close()
    return rc, out, err


def main():
    if len(sys.argv) > 2 and sys.argv[1] == "--file":
        data = open(sys.argv[2], "rb").read().decode("utf-8")
    else:
        data = sys.stdin.read()
    for line in data.splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        try:
            rc, out, err = run(line)
        except Exception as e:
            print(f"### $ {line}\n[error] {e}\n### exit=-1")
            continue
        print(f"### $ {line}")
        if out:
            sys.stdout.write(out if out.endswith("\n") else out + "\n")
        if err:
            sys.stdout.write("[stderr] " + (err if err.endswith("\n") else err + "\n"))
        print(f"### exit={rc}")


if __name__ == "__main__":
    main()
