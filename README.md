# Milk Choco iOS Hack / Cheat Panel

Dự án hack/cheat cho **Milk Choco iOS 1.58.0** dùng Frida trên iPhone đã jailbreak. Host Windows chạy web panel local, attach vào game đang chạy, điều khiển ESP, aimbot, packet kit, bypass XIGNcode và các tiện ích trên thiết bị.

Panel mặc định: `http://127.0.0.1:8777/`

---

## Yêu cầu

### Host Windows

- Windows 10/11
- Python 3.12 (`py -3`)
- Node.js 18+ và npm
- Python package trong `requirements-desktop.txt`
- Cùng mạng local với iPhone

### iPhone

- Đã jailbreak, ví dụ **RootHide** trên iOS 17.6.1
- OpenSSH đã cài và chạy
- `frida-server` 17.25.1 đặt tại `/usr/sbin/frida-server`
- `frida-server` lắng nghe `0.0.0.0:27044`
- Game Milk Choco đã cài, ở trạng thái đang chạy hoặc có thể mở thủ công

Thông tin thiết bị mẫu:

- IP: `192.168.100.4`
- SSH port: `2223`
- SSH user: `mobile`
- SSH password: `<password>`
- Frida port: `27044`

Trước khi chạy launcher, set password vào môi trường:

```bat
set TS_PASS=<password>
```

Launcher tự quét subnet để tìm IP/port. Có thể ghi đè bằng biến môi trường:

- `TS_HOST`
- `TS_PORT`
- `TS_PASS`
- `FRIDA_PORT`
- `WEB_PORT`

---

## Cài đặt host

Từ thư mục `tinysweet-frida`:

```bat
py -3 -m pip install -r requirements-desktop.txt
cd agent
npm install
cd ..
py -3 tools\build.py
```

`tools\build.py` tạo bundle Frida:

- đọc `scripts/offsets.js`, `scripts/bypass.js`, `scripts/overlay.js`, `scripts/cheat.js`
- gộp thành `agent/src/agent.js`
- build ra `scripts/_agent.js`
- inject console shim để panel nhận log qua `send({t:'debug'})`

---

## Cài frida-server trên iPhone

SSH vào iPhone:

```bash
ssh mobile@192.168.100.4 -p 2223
```

Kiểm tra frida-server:

```bash
/usr/sbin/frida-server --version
```

Khởi động trực tiếp:

```bash
echo <password> | sudo -S /bin/sh -c "nohup /usr/sbin/frida-server -l 0.0.0.0:27044 >/tmp/frida.log 2>&1 &"
```

Hoặc dùng script có sẵn trong `tools/frida-start.sh` (chạy trên iPhone sau khi set `TS_PASS`):

```bash
export TS_PASS=<password>
zsh tools/frida-start.sh
```

Kiểm tra từ Windows:

```bat
python -c "import socket; s=socket.create_connection(('192.168.100.4',27044),2); print('frida ok')"
```

---

## Chạy panel

Mở game trước hoặc để panel attach game đang chạy. Sau đó:

```bat
Start-Web.bat
```

`Start-Web.bat` mở terminal riêng **Milk Choco iOS - Live Log**, chạy `tools/start_web.py`, tự quét iPhone, tự attach running game qua `/send?cmd=attach`. Launcher không tự launch game, không spawn/kill process game.

Console log màu hiển thị trực tiếp:

- `[OK]` xanh
- `[WARN]` vàng
- `[FAIL]` đỏ
- `[LOG ...]` là log từ agent Frida

Panel local:

```text
http://127.0.0.1:8777/
```

---

## Tổng quan tính năng

- ESP: box, trace, counter, name, HP, distance, FOV ring
- Aimbot: ghi yaw/pitch vào CameraData, chọn head/neck/body, priority nearest/crosshair/low HP
- Friendly fire: mở gate cho calc + packet, self vẫn bị block
- Speed hack self-only
- Respawn, TP button, knockback button, AIM floating button
- Fullscreen: design size 1169x540, policy EXACT_FIT
- Packet Kit: throw grenade, totem buff/clear, electric, khaos, octobber, explosion, bottle fire, knockback, sync move/jump, respawn packet, call throw, clan create, raw float/string, kick all, claim all, spam kit
- Claims: AD reward, class reward, bonus costume, pass tier
- Rename: unlimited packet path
- Bypass: XIGNcode layer 1-5, ptrace/sysctl/file checks, terminate/signal paths, ObjC throw watch
- Anti-kick slot patch: packet case 217 consumed trước GameEnd
- Guard: sprite cleanup, action tick fault, null sprite branch

---

## Cấu trúc thư mục

```text
tinysweet-frida/
├─ Start-Web.bat              launcher console + web panel
├─ Build-Windows-App.bat      build EXE bằng PyInstaller
├─ Run-Windows-App.bat        chạy EXE đã build
├─ desktop_app.py             webview wrapper cho EXE
├─ esp_settings.json          settings lưu từ panel
├─ requirements-desktop.txt   Python deps cho host
│
├─ scripts/
│  ├─ offsets.js              single source of truth cho offset/VA
│  ├─ bypass.js               XIGNcode bypass + exception watch
│  ├─ overlay.js              command parser + floating buttons
│  ├─ cheat.js                ESP, aimbot, packets, guards, RPC exports
│  └─ _agent.js               bundle Frida đã build
│
├─ tools/
│  ├─ panel.py                web panel + HTTP endpoints
│  ├─ start_web.py            live-log launcher, autodetect IP/port, attach
│  ├─ build.py                frida-compile bundle builder
│  ├─ build_windows_app.py    PyInstaller builder
│  ├─ ssh.py / ps.py / pull.py / cmd.py
│  ├─ frida-start.sh          script khởi động frida-server trên iPhone
│  └─ start_mitm*.bat         MITM helpers
│
├─ agent/
│  ├─ src/agent.js            source bundle sau inject
│  ├─ package.json            npm deps cho frida-compile
│  └─ node_modules/           deps đã cài
│
├─ assets/
│  ├─ fontawesome/            icon font cho panel
│  ├─ mcoioscheat-logo.png
│  └─ mcoioscheat-mark.png
│
├─ dist/
│  └─ Milk Choco iOS Cheat/   EXE và runtime đã đóng gói
│
└─ build/                     PyInstaller work dir/log
```

---

## Offset và reverse engineering

`scripts/offsets.js` là nguồn duy nhất. Mọi script khác đọc `OFFSETS`. Khi game cập nhật:

1. Dump offset mới từ IDA vào file dạng `1.58.0.txt`
2. Đối chiếu mangled name (`_ZN...`) và function `sub_...`
3. Sửa `scripts/offsets.js`
4. Chạy lại:

```bat
py -3 tools\build.py
```

Quy ước địa chỉ:

```text
IDA image base = 0x100000000
offset         = IDA_VA - 0x100000000
runtime VA     = module_base + offset
```

XIGNcode là framework riêng, module base của `xigncode.framework/xigncode`.

---

## Endpoint panel

```text
GET  /                         render UI
GET  /state                    state + dev debug
GET  /send?cmd=<cmd>           gửi lệnh vào agent
GET  /call?fn=<fn>&arg=<arg>   gọi RPC export
GET  /connect?ip=<ip>&port=<p> connect frida remote
GET  /autodetect               quét subnet tìm frida-server
GET  /eval?f=<file.js>         eval file JS trong agent
```

Ví dụ:

```text
/send?cmd=attach
/send?cmd=esp+on
/call?fn=state
```

---

## Build EXE

Chỉ build khi app đang chạy đã được đóng:

```bat
Build-Windows-App.bat
```

EXE nằm ở:

```text
dist\Milk Choco iOS Cheat.exe
```

Chạy:

```bat
Run-Windows-App.bat
```

---

## Ghi chú kỹ thuật

- Panel owns Frida session; không mở client Frida thứ hai.
- Frida bridge `exceptions` giữ `'propagate'`.
- Không ghi file log; log hiện trực tiếp trong console.
- Không tự launch game; attach running game.
- Full names trên UI: Dashboard, Kit, Arsenal, ESP, Combat, Appearance, System, Debug.
- Settings lưu ở `esp_settings.json`.
