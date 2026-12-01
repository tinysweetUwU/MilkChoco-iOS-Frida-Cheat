import os
import sys
import paramiko

HOST = os.environ.get("TS_HOST", "192.168.100.4")
PORT = int(os.environ.get("TS_PORT", "2223"))
USER = os.environ.get("TS_USER", "mobile")
PASS = os.environ.get("TS_PASS", "")


def main():
    if not PASS:
        raise SystemExit("Chua dat TS_PASS trong bien moi truong.")
    remote, local = sys.argv[1], sys.argv[2]
    c = paramiko.SSHClient()
    c.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    c.connect(HOST, port=PORT, username=USER, password=PASS, timeout=20,
              look_for_keys=False, allow_agent=False)
    try:
        sftp = c.open_sftp()
        sftp.get(remote, local)
        st = sftp.stat(remote)
        sftp.close()
        print(f"[pull] {remote} -> {local} ({st.st_size} bytes)")
    finally:
        c.close()


if __name__ == "__main__":
    main()
