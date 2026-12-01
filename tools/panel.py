import html
import json
import os
import socket
import subprocess
import sys
import threading
import time
import urllib.parse
import webbrowser
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

import frida

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
AGENT = os.path.join(ROOT, "scripts", "_agent.js")
BUNDLE = os.environ.get("FRIDA_BUNDLE", "com.gameparadiso.milkchoco")
WEB_PORT = int(os.environ.get("ESP_WEB_PORT", "8777"))


def host():
    d = S.get('device') or {}
    ip = (d.get('ip') or '').strip()
    port = int(d.get('port') or 0)
    if not ip or port <= 0:
        return ''
    return '%s:%d' % (ip, port)


def device():
    global _dev
    if _dev is None:
        _dev = frida.get_device_manager().add_remote_device(host())
    return _dev


def local_subnet():
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(('8.8.8.8', 80))
        ip = s.getsockname()[0]
        s.close()
        return '.'.join(ip.split('.')[:3])
    except Exception:
        return '192.168.100'


def _tcp_open(ip, port, timeout=0.15):
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        s.settimeout(timeout)
        r = s.connect_ex((ip, int(port)))
        s.close()
        return r == 0
    except Exception:
        return False


def _is_frida(ip, port):
    try:
        d = frida.get_device_manager().add_remote_device('%s:%d' % (ip, int(port)))
        d.enumerate_processes()
        return d
    except Exception:
        return None


def autodetect():
    sub = local_subnet()
    ports = []
    for p in [int(S['device'].get('port') or 0), 27044, 27043]:
        if p and p not in ports:
            ports.append(p)
    ips = []
    saved_ip = (S['device'].get('ip') or '').strip()
    if saved_ip:
        ips.append(saved_ip)
    ips += [sub + '.' + str(i) for i in range(1, 255)]
    cands = []

    def probe(args):
        ip, port = args
        if _tcp_open(ip, port):
            cands.append((ip, port))

    tasks = [(ip, p) for ip in ips for p in ports]
    with ThreadPoolExecutor(max_workers=160) as ex:
        list(ex.map(probe, tasks))
    seen = set()
    for ip, port in cands:
        if (ip, port) in seen:
            continue
        seen.add((ip, port))
        if _is_frida(ip, port) is not None:
            return {'ok': True, 'ip': ip, 'port': port}
    return {'ok': False}


def connect_device(ip, port):
    global _dev, _session, _script, _pid
    ip = (ip or '').strip()
    try:
        port = int(port)
    except Exception:
        port = 0
    if not ip or port <= 0:
        return {'ok': False, 'err': 'ip/port khong hop le'}
    with _lock:
        if _session:
            try: _session.detach()
            except Exception: pass
        _dev = None; _session = None; _script = None; _pid = None
        STATE.update({'running': False})
    S.setdefault('device', {})['ip'] = ip
    S['device']['port'] = port
    save_settings()
    try:
        device().enumerate_processes()
    except Exception as e:
        return {'ok': False, 'host': host(), 'err': str(e)}
    return {'ok': True, 'host': host()}

S = {'esp': True, 'box': True, 'trace': True, 'counter': True, 'name': True,
     'hp': True, 'dist': True, 'team': 'enemy', 'boxscale': 1.0, 'charh': 8.0,
     'lineW': 2.0, 'frameW': 2.0, 'traceW': 2.0, 'fovW': 2.0, 'lineA': 1.0, 'boxfillA': 0.35, 'fovring': True,
     'barH': 14.0, 'barFS': 11.0, 'barA': 0.55,
     'norecoil': False, 'nospread': False, 'fastreload': False, 'headshot': 1.0, 'dmgon': False,
     'milkflash': False, 'bottleauto': False,
     'reloadrate': 1000.0, 'skilldmgon': False, 'skilldmg': 1.0,
     'bodyshoton': False, 'bodyshot': 1.0, 'aifreeze': False,
     'fadeenemy': False, 'fadealpha': 0.25,
     'freebuy': False, 'freeunlock': False, 'automatch': False,
     'kickSlot': 0, 'knockforce': 8.0, 'packetTarget': 'self', 'packetSeq': 0, 'unlockClass': 1,
     'tpbtn': True, 'kbtn': True, 'kbtnTarget': 'near',
     'atk': False, 'atkdist': 60.0, 'friendlyFire': False, 'respawn': False, 'hole': False, 'holed': 3.0, 'psizeon': False,
     'speedon': False, 'speedmult': 1.0, 'infiniteJump': False,
     'size': 1.0,
     'device': {'ip': '', 'port': 0},
     'colors': {'box': '#ff3b30', 'boxfill': '#000000', 'trace': '#30d158',
                'name': '#ffffff', 'hp': '#ffffff', 'dist': '#ffffff',
                'counter': '#ffffff', 'fov': '#ffffff',
                'bar': '#000000', 'bartext': '#ffffff'},
     'aim': {'on': False, 'fov': 25.0, 'speed': 0.35, 'part': 'head', 'target': 'nearest',
             'when': 'always', 'dist': 50.0, 'hp': 30.0}}
LAST = ""
STATE = {"running": False}

SETTINGS_FILE = os.path.join(ROOT, "esp_settings.json")


def utf8_hex(text):
    return ('' if text is None else str(text)).encode('utf-8').hex()


def save_settings():
    try:
        with open(SETTINGS_FILE, "w", encoding="utf-8") as f:
            json.dump(S, f, ensure_ascii=False, indent=1)
    except Exception as e:
        print("[settings save err]", e, flush=True)


def load_settings():
    try:
        with open(SETTINGS_FILE, "r", encoding="utf-8") as f:
            d = json.load(f)
        for k, v in d.items():
            if k not in S:
                continue  
            if isinstance(S[k], dict) and isinstance(v, dict):
                S[k].update(v)
            else:
                S[k] = v
        print("[settings] loaded " + SETTINGS_FILE, flush=True)
    except Exception:
        pass


load_settings()

_lock = threading.RLock()
_dev = None
_session = None
_script = None
_pid = None


def on_message(msg, data):
    if msg.get("type") == "send":
        p = msg.get("payload") or {}
        if isinstance(p, dict) and p.get("t") == "state":
            STATE.update(p)
            STATE["running"] = True
        elif isinstance(p, dict) and p.get("t") == "shot":
            STATE["shot"] = p
        elif isinstance(p, dict) and p.get("t") == "debug":
            print("[log]", p.get("text"), flush=True)
    elif msg.get("type") == "error":
        print("[frida-error]", msg.get("stack") or msg.get("description"), flush=True)
    elif msg.get("type") == "log":
        print("[log]", msg.get("payload"), flush=True)


def on_destroyed():
    print("[frida-error] script destroyed", flush=True)


def on_detached(reason):
    print("[frida-error] detached:", reason, flush=True)


def wire_script(script, session=None):
    script.on("message", on_message)
    script.on("destroyed", on_destroyed)
    if session is not None:
        try:
            session.on("detached", on_detached)
        except Exception:
            pass


def _load_src():
    with open(AGENT, "r", encoding="utf-8") as f:
        return f.read()


def build():
    subprocess.run([sys.executable, os.path.join(ROOT, "tools", "build.py"),
                    "scripts/offsets.js", "scripts/bypass.js", "scripts/overlay.js", "scripts/cheat.js"],
                   cwd=ROOT, check=True)


def kill_all():
    killed = []
    try:
        for p in device().enumerate_processes():
            if 'milkchoco' in (p.name or '').lower():
                try:
                    device().kill(p.pid); killed.append(p.pid)
                except Exception:
                    pass
    except Exception:
        pass
    return killed


def push_settings():
    a = S['aim']
    cmds = []
    for k in ('esp', 'box', 'trace', 'counter', 'name', 'hp', 'dist', 'fovring'):
        cmds.append('%s %s' % (k, 'on' if S[k] else 'off'))
    cmds.append('team ' + S['team'])
    cmds.append('boxscale %s' % S['boxscale'])
    cmds.append('charh %s' % S['charh'])
    cmds.append('framew %s' % S['frameW'])
    cmds.append('tracew %s' % S['traceW'])
    cmds.append('fovw %s' % S['fovW'])
    cmds.append('linea %s' % S['lineA'])
    cmds.append('boxfa %s' % S['boxfillA'])
    cmds.append('barh %s' % S['barH'])
    cmds.append('barfs %s' % S['barFS'])
    cmds.append('bara %s' % S['barA'])
    cmds.append('norecoil %s' % ('on' if S['norecoil'] else 'off'))
    cmds.append('nospread %s' % ('on' if S['nospread'] else 'off'))
    cmds.append('fastreload %s' % ('on' if S['fastreload'] else 'off'))
    cmds.append('reloadrate %s' % S['reloadrate'])
    cmds.append('milkflash %s' % ('on' if S['milkflash'] else 'off'))
    cmds.append('bottleauto %s' % ('on' if S['bottleauto'] else 'off'))
    cmds.append('headshot %s' % S['headshot'])
    cmds.append('bodyshoton %s' % ('on' if S['bodyshoton'] else 'off'))
    cmds.append('bodyshot %s' % S['bodyshot'])
    cmds.append('dmgon %s' % ('on' if S['dmgon'] else 'off'))
    cmds.append('skilldmgon %s' % ('on' if S['skilldmgon'] else 'off'))
    cmds.append('skilldmg %s' % S['skilldmg'])
    cmds.append('atk %s' % ('on' if S['atk'] else 'off'))
    cmds.append('atkdist %s' % S['atkdist'])
    cmds.append('friendlyfire %s' % ('on' if S['friendlyFire'] else 'off'))
    cmds.append('aifreeze %s' % ('on' if S['aifreeze'] else 'off'))
    cmds.append('respawn %s' % ('on' if S['respawn'] else 'off'))
    cmds.append('hole %s' % ('on' if S['hole'] else 'off'))
    cmds.append('holed %s' % S['holed'])
    cmds.append('psizeon %s' % ('on' if S['psizeon'] else 'off'))
    cmds.append('fadeenemy %s' % ('on' if S['fadeenemy'] else 'off'))
    cmds.append('fadealpha %s' % S['fadealpha'])
    cmds.append('speedon %s' % ('on' if S['speedon'] else 'off'))
    cmds.append('speedmult %s' % S['speedmult'])
    cmds.append('freebuy %s' % ('on' if S['freebuy'] else 'off'))
    cmds.append('freeunlock %s' % ('on' if S['freeunlock'] else 'off'))
    cmds.append('automatch %s' % ('on' if S['automatch'] else 'off'))
    cmds.append('infinitejump %s' % ('on' if S['infiniteJump'] else 'off'))
    cmds.append('kickslot %s' % S['kickSlot'])
    cmds.append('knockforce %s' % S['knockforce'])
    cmds.append('packettarget %s' % S['packetTarget'])
    cmds.append('packetseq %s' % S['packetSeq'])
    cmds.append('unlockclass %s' % S['unlockClass'])
    cmds.append('tpbtn %s' % ('on' if S['tpbtn'] else 'off'))
    cmds.append('kbtn %s' % ('on' if S['kbtn'] else 'off'))
    cmds.append('kbtntarget %s' % S['kbtnTarget'])
    cmds.append('psize %s' % S['size'])
    for k, v in S['colors'].items():
        cmds.append('color %s %s' % (k, v))
    cmds.append('aim ' + ('on' if a['on'] else 'off'))
    cmds.append('fov %s' % a['fov'])
    cmds.append('aimspeed %s' % a['speed'])
    cmds.append('aimpart %s' % a['part'])
    cmds.append('aimtarget %s' % a['target'])
    cmds.append('aimwhen %s' % a['when'])
    cmds.append('aidist %s' % a['dist'])
    cmds.append('ahp %s' % a['hp'])
    for c in cmds:
        cmd(c, record=False)


def launch():
    global _session, _script, _pid
    with _lock:
        try:
            if _pid:
                try: device().kill(_pid)
                except Exception: pass
            time.sleep(0.3)
        except Exception:
            pass
        kill_all()
        time.sleep(0.5)
        _pid = device().spawn([BUNDLE])
        _session = device().attach(_pid)
        _script = _session.create_script(_load_src())
        wire_script(_script, _session)
        _script.load()
        device().resume(_pid)
    time.sleep(0.6)
    try:
        push_settings()
    except Exception as e:
        print("[push err]", e, flush=True)
    STATE.update({"running": True})
    return "Đã launch app + ESP (pid %s)" % _pid


def attach_running():
    global _session, _script, _pid
    with _lock:
        try:
            if _script:
                try: _script.unload()
                except Exception: pass
            if _session:
                try: _session.detach()
                except Exception: pass
        except Exception:
            pass
        _session = _script = None
        targets = []
        try:
            for p in device().enumerate_processes():
                name = (p.name or "")
                low = name.lower()
                if name == BUNDLE or BUNDLE in name or "milkchoco" in low or "milk choco" in low:
                    targets.append(p)
        except Exception as e:
            return "attach loi: %s" % e
        if not targets:
            return "Khong thay game dang chay"
        _pid = targets[0].pid
        try:
            _session = device().attach(_pid)
            _script = _session.create_script(_load_src())
            wire_script(_script, _session)
            _script.load()
        except Exception as e:
            _session = _script = None
            _pid = None
            return "attach loi: %s" % e
    time.sleep(0.4)
    try:
        push_settings()
    except Exception as e:
        print("[push err]", e, flush=True)
    STATE.update({"running": True})
    return "Đã attach game (pid %s)" % _pid


def kill_app():
    global _session, _script, _pid
    with _lock:
        try:
            kill_all()
        except Exception:
            pass
        _session = _script = None
        _pid = None
        STATE.update({"running": False})
    return "Đã kill game"


def cmd(s, record=True):
    global LAST
    if record: LAST = s
    with _lock:
        if not _script:
            return False
        try:
            ex = getattr(_script, "exports_sync", None) or _script.exports
            ex.cmd(s)
            return True
        except Exception as e:
            print("[cmd err]", e, flush=True)
            return False


def call_rpc(fn, arg=None):
    with _lock:
        if not _script:
            return {"err": "no session"}
        try:
            ex = getattr(_script, "exports_sync", None) or _script.exports
            f = getattr(ex, fn)
            return f(arg) if arg is not None else f()
        except Exception as e:
            return {"err": "%s: %s" % (type(e).__name__, e)}


def eval_js_file(path):
    try:
        src = open(path, "r", encoding="utf-8").read()
    except Exception as e:
        return {"err": "read file: %s" % e}
    if not _session:
        return {"err": "no session"}
    box = {}
    try:
        s = _session.create_script(src)
    except Exception as e:
        return {"err": "create: %s" % e}

    def on_msg(m, d):
        if m.get("type") == "send":
            box.setdefault("all", []).append(m.get("payload"))
            box["last"] = time.time()
        elif m.get("type") == "error":
            box["all"] = [m.get("stack") or m.get("description")]
            box["last"] = time.time()
    s.on("message", on_msg)
    try:
        s.load()
        t0 = time.time()
        box["last"] = t0
        while True:
            n = len(box.get("all", []))
            now = time.time()
            if n > 0 and now - box.get("last", now) > 1.0:
                break
            if now - t0 > 28:
                break
            time.sleep(0.05)
    finally:
        try: s.unload()
        except Exception: pass
    ps = box.get("all")
    if not ps:
        return {"err": "timeout"}
    return {"payloads": ps}


def poll_state():
    with _lock:
        if not _script:
            return dict(STATE)
        try:
            ex = getattr(_script, "exports_sync", None) or _script.exports
            st = ex.state()
            if st:
                STATE.update(st); STATE["running"] = True
        except Exception:
            pass
    return dict(STATE)


def apply(cmdstr):
    p = cmdstr.split()
    k = p[0] if p else ''
    v = p[1] if len(p) > 1 else ''
    if k in ('esp', 'box', 'trace', 'counter', 'name', 'hp', 'dist', 'fovring'):
        S[k] = (v == 'on')
    elif k == 'team':
        S['team'] = v
    elif k == 'boxscale':
        try: S['boxscale'] = round(max(0.3, min(4.0, float(v))), 2)
        except ValueError: pass
    elif k == 'charh':
        try: S['charh'] = round(max(1.0, min(15.0, float(v))), 1)
        except ValueError: pass
    elif k == 'framew':
        try: S['frameW'] = round(max(0.5, min(8.0, float(v))), 1)
        except ValueError: pass
    elif k == 'tracew':
        try: S['traceW'] = round(max(0.5, min(8.0, float(v))), 1)
        except ValueError: pass
    elif k == 'fovw':
        try: S['fovW'] = round(max(0.5, min(8.0, float(v))), 1)
        except ValueError: pass
    elif k == 'linea':
        try: S['lineA'] = round(max(0.05, min(1.0, float(v))), 2)
        except ValueError: pass
    elif k == 'boxfa':
        try: S['boxfillA'] = round(max(0.02, min(1.0, float(v))), 2)
        except ValueError: pass
    elif k == 'barh':
        try: S['barH'] = round(max(8.0, min(30.0, float(v))), 1)
        except ValueError: pass
    elif k == 'barfs':
        try: S['barFS'] = round(max(8.0, min(16.0, float(v))), 1)
        except ValueError: pass
    elif k == 'bara':
        try: S['barA'] = round(max(0.1, min(1.0, float(v))), 2)
        except ValueError: pass
    elif k == 'norecoil':
        S['norecoil'] = (v == 'on')
    elif k == 'nospread':
        S['nospread'] = (v == 'on')
    elif k == 'fastreload':
        S['fastreload'] = (v == 'on')
    elif k == 'reloadrate':
        try: S['reloadrate'] = round(max(1.0, min(10000.0, float(v))), 1)
        except ValueError: pass
    elif k == 'milkflash':
        S['milkflash'] = (v == 'on')
    elif k == 'bottleauto':
        S['bottleauto'] = (v == 'on')
    elif k == 'headshot':
        try: S['headshot'] = round(max(0.0, min(10.0, float(v))), 1)
        except ValueError: pass
    elif k == 'bodyshoton':
        S['bodyshoton'] = (v == 'on')
    elif k == 'bodyshot':
        try: S['bodyshot'] = round(max(0.0, min(10.0, float(v))), 2)
        except ValueError: pass
    elif k == 'dmgon':
        S['dmgon'] = (v == 'on')
    elif k == 'skilldmgon':
        S['skilldmgon'] = (v == 'on')
    elif k == 'skilldmg':
        try: S['skilldmg'] = round(max(0.0, min(20.0, float(v))), 2)
        except ValueError: pass
    elif k == 'atk':
        S['atk'] = (v == 'on')
    elif k == 'atkdist':
        try: S['atkdist'] = round(max(1.0, min(500.0, float(v))), 1)
        except ValueError: pass
    elif k in ('friendlyfire', 'friendlyFire'):
        S['friendlyFire'] = (v == 'on')
    elif k == 'aifreeze':
        S['aifreeze'] = (v == 'on')
    elif k == 'respawn':
        S['respawn'] = (v == 'on')
    elif k == 'hole':
        S['hole'] = (v == 'on')
    elif k == 'holed':
        try: S['holed'] = round(max(0.3, min(20.0, float(v))), 1)
        except ValueError: pass
    elif k == 'psizeon':
        S['psizeon'] = (v == 'on')
    elif k == 'fadeenemy':
        S['fadeenemy'] = (v == 'on')
    elif k == 'fadealpha':
        try: S['fadealpha'] = round(max(0.0, min(1.0, float(v))), 2)
        except ValueError: pass
    elif k == 'speedon':
        S['speedon'] = (v == 'on')
    elif k == 'speedmult':
        try: S['speedmult'] = round(max(1.0, min(8.0, float(v))), 2)
        except ValueError: pass
    elif k == 'freebuy':
        S['freebuy'] = (v == 'on')
    elif k == 'freeunlock':
        S['freeunlock'] = (v == 'on')
    elif k == 'automatch':
        S['automatch'] = (v == 'on')
    elif k == 'infinitejump':
        S['infiniteJump'] = (v == 'on')
    elif k == 'kickslot':
        try: S['kickSlot'] = max(0, min(15, int(float(v))))
        except ValueError: pass
    elif k == 'knockforce':
        try: S['knockforce'] = round(max(0.0, min(100.0, float(v))), 1)
        except ValueError: pass
    elif k == 'packettarget':
        if v in ('self', 'lock', 'near', 'seq', 'all'): S['packetTarget'] = v
    elif k == 'packetseq':
        try: S['packetSeq'] = max(0, min(0xffffffff, int(float(v))))
        except ValueError: pass
    elif k == 'unlockclass':
        try: S['unlockClass'] = max(1, min(255, int(float(v))))
        except ValueError: pass
    elif k == 'tpbtn':
        S['tpbtn'] = (v == 'on')
    elif k == 'kbtn':
        S['kbtn'] = (v == 'on')
    elif k == 'kbtntarget':
        if v in ('near', 'all'): S['kbtnTarget'] = v
    elif k == 'psize':
        try: S['size'] = round(max(0.2, min(10.0, float(v))), 2)
        except ValueError: pass
    elif k == 'color':
        if v in S['colors']:
            hx = (p[2] if len(p) > 2 else '').replace('#', '')
            if len(hx) == 6:
                S['colors'][v] = '#' + hx
    elif k == 'aim':
        S['aim']['on'] = (v == 'on')
    elif k == 'fov':
        try: S['aim']['fov'] = round(max(1, min(180, float(v))), 1)
        except ValueError: pass
    elif k == 'aimspeed':
        try: S['aim']['speed'] = round(max(0.05, min(1, float(v))), 2)
        except ValueError: pass
    elif k == 'aimpart':
        if v in ('head', 'neck', 'body'): S['aim']['part'] = v
    elif k == 'aimtarget':
        if v in ('nearest', 'cross', 'lowhp'): S['aim']['target'] = v
    elif k == 'aimwhen':
        if v in ('always', 'dist', 'hp'): S['aim']['when'] = v
    elif k == 'aidist':
        try: S['aim']['dist'] = round(max(1.0, min(500.0, float(v))), 1)
        except ValueError: pass
    elif k == 'ahp':
        try: S['aim']['hp'] = round(max(0.0, min(200.0, float(v))), 1)
        except ValueError: pass
    save_settings()


CSS = """
:root{
  color-scheme:dark;
  --bg:#191b22;
  --side:#20232c;
  --panel:#232630;
  --panel-2:#2b2e39;
  --line:rgba(232,233,240,.12);
  --line-soft:rgba(232,233,240,.07);
  --text:#e8e9f0;
  --muted:#a0a4b3;
  --soft:#7f8494;
  --accent:#5cc8a0;
  --accent-wash:rgba(92,200,160,.14);
  --good:#5cc8a0;
  --danger:#d97970;
  --danger-wash:rgba(217,121,112,.12);
  --shadow:0 18px 44px rgba(0,0,0,.28);
  --shadow-soft:0 8px 20px rgba(0,0,0,.22);
  --mono:"SFMono-Regular",Consolas,"Liberation Mono",monospace;
  --ease:cubic-bezier(.2,.8,.24,1);
  --speed:.2s;
}
*{box-sizing:border-box}
html,body{min-height:100%;margin:0}
html{scroll-behavior:auto}
body{background:radial-gradient(900px 520px at 86% -12%,rgba(92,200,160,.05),transparent 70%),var(--bg);color:var(--text);font-family:Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:16px;line-height:1.5;-webkit-font-smoothing:antialiased;overflow-x:hidden}
button,input{font:inherit}
button{color:inherit}
::selection{background:var(--accent);color:#ffffff}
.app{display:flex;min-height:100vh;isolation:isolate}
.side{width:240px;flex:0 0 240px;height:100vh;position:sticky;top:0;z-index:5;display:flex;flex-direction:column;padding:12px 11px;gap:5px;background:linear-gradient(180deg,#20232c,#1d2028);border-right:1px solid var(--line-soft);box-shadow:8px 0 26px rgba(232,233,240,.04);overflow-y:auto;overflow-x:hidden}
.brand{display:grid;grid-template-columns:40px 1fr;align-items:center;gap:10px;padding:7px;margin-bottom:3px;border:1px solid var(--line-soft);border-radius:11px;background:var(--panel);box-shadow:var(--shadow-soft)}
.brandlogo{width:40px;height:40px;object-fit:contain;padding:4px;border:1px solid var(--line);border-radius:50%;background:var(--panel)}
.brandname{font-size:12px;font-weight:850;letter-spacing:.05em;color:var(--text);line-height:1.2}
.brandsub{display:block;margin-top:3px;font-family:var(--mono);font-size:9px;font-weight:700;letter-spacing:.1em;color:var(--soft)}
.navlabel{margin:4px 8px 2px;font-family:var(--mono);font-size:9px;font-weight:800;letter-spacing:.2em;color:var(--soft)}
.nav{display:flex;flex:0 0 auto;flex-direction:column;gap:3px;align-items:stretch}
.navbtn{position:relative;overflow:hidden;width:100%;min-height:38px;padding:0 12px;border:0;border-radius:10px;display:flex;align-items:center;text-align:left;background:transparent;color:#a0a4b3;font-size:11px;font-weight:820;letter-spacing:.07em;cursor:pointer;transition:background var(--speed) var(--ease),color var(--speed) var(--ease),transform var(--speed) var(--ease)}
.navbtn::before{content:"";position:absolute;left:0;top:8px;bottom:8px;width:2px;border-radius:2px;background:transparent}
.navbtn>span{flex:1;min-width:0;white-space:nowrap}
.navbtn:hover{background:#353a48;color:var(--text);transform:translateX(2px)}
.navbtn.on{background:var(--accent);color:#ffffff}
.navbtn.on::before{background:var(--accent)}
.main{flex:1;min-width:0;max-width:1560px;margin:0 auto;padding:28px 40px 80px;position:relative;z-index:1}
.top{display:flex;align-items:center;justify-content:space-between;gap:18px;flex-wrap:wrap;margin-bottom:18px;padding:20px 22px;border:1px solid var(--line-soft);border-radius:18px;background:var(--panel);box-shadow:var(--shadow)}
.eyebrow{font-family:var(--mono);font-size:9px;font-weight:800;letter-spacing:.2em;color:var(--text);margin-bottom:5px}
.top h1{font-size:27px;line-height:1.05;font-weight:850;letter-spacing:-.03em;margin:0;color:var(--text)}
.sub{margin:5px 0 0;color:var(--muted);font-size:13px;max-width:560px}
.pills{display:flex;align-items:center;justify-content:flex-end;gap:9px;flex-wrap:wrap}
.pill,.chip{min-height:34px;padding:7px 12px;border:1px solid var(--line-soft);border-radius:999px;display:inline-flex;align-items:center;gap:6px;background:var(--panel-2);color:var(--muted);font-size:10.5px;font-weight:820;letter-spacing:.06em;white-space:nowrap;box-shadow:0 4px 12px rgba(232,233,240,.04)}
.pill i{color:var(--text);font-size:12px}
.pill b{color:var(--text);font-family:var(--mono);font-size:11px}
.chip.conn.ok,.chip.conn.bad{color:var(--text);background:var(--panel)}
.cdot{width:8px;height:8px;border-radius:50%;background:var(--accent)}
.cdot.off{background:#454b5b}
.toolbar{display:flex;align-items:center;gap:14px;margin-bottom:18px}
.search{flex:1;max-width:560px;height:46px;padding:0 14px;display:flex;align-items:center;gap:9px;border:1px solid var(--line-soft);border-radius:12px;background:var(--panel);box-shadow:var(--shadow-soft)}
.search:focus-within{border-color:rgba(92,200,160,.24)}
.search>i{color:var(--text);font-size:14px}
.search input{width:100%;border:0;outline:0;background:transparent;color:var(--text);font-size:14px}
.search input::placeholder{color:#7f8494}
.toolmeta{font-family:var(--mono);font-size:9px;letter-spacing:.12em;color:var(--muted);white-space:nowrap}
.toolmeta b{color:var(--text)}
.khint{padding:5px 10px;border-radius:999px;background:#353a48;color:var(--text);font-family:var(--mono);font-size:9px;letter-spacing:.08em}
.view{display:none;min-width:0}
.view.on{display:block;animation:viewIn .24s var(--ease) both}
@keyframes viewIn{from{opacity:0;transform:translateY(7px)}to{opacity:1;transform:none}}
.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:18px;align-items:start}
.card{min-width:0;padding:22px;border:1px solid var(--line-soft);border-radius:17px;background:var(--panel);box-shadow:var(--shadow);position:relative;overflow:hidden;transition:transform var(--speed) var(--ease),border-color var(--speed) var(--ease)}
.card::before{content:"";position:absolute;left:22px;right:22px;top:0;height:1px;background:linear-gradient(90deg,transparent,rgba(18,58,82,.2),transparent);opacity:.5}
.card:hover{transform:translateY(-2px);border-color:rgba(92,200,160,.12)}
.card.full{grid-column:1/-1}
.card h2{margin:0 0 14px;padding:0 0 11px;border-bottom:1px solid var(--line-soft);color:var(--text);font-size:11px;font-weight:850;letter-spacing:.15em}
.cardhead{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:14px;padding-bottom:11px;border-bottom:1px solid var(--line-soft)}
.cardhead h2{margin:0;padding:0;border:0}
.view.on .card{animation:cardIn .34s var(--ease) backwards}
.view.on .card:nth-child(2){animation-delay:.04s}
.view.on .card:nth-child(3){animation-delay:.08s}
.view.on .card:nth-child(4){animation-delay:.12s}
.view.on .card:nth-child(5){animation-delay:.16s}
@keyframes cardIn{from{opacity:0;transform:translateY(9px) scale(.992)}to{opacity:1;transform:none}}
.toggle-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));column-gap:24px}
.row{min-width:0;min-height:46px;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:9px 11px;margin:0 -11px;border-radius:12px;transition:background var(--speed) var(--ease)}
.row:hover{background:#282c37}
.row .lab{min-width:0;font-size:13px;font-weight:640;color:#e8e9f0;overflow-wrap:anywhere}
.sw{position:relative;flex:0 0 52px;width:52px;height:28px;padding:0;border:1px solid var(--line);border-radius:999px;background:var(--panel);cursor:pointer;transition:background var(--speed) var(--ease)}
.sw .knob{position:absolute;top:4px;left:4px;width:20px;height:20px;border-radius:50%;background:#7f8494;transition:transform var(--speed) var(--ease),background var(--speed) var(--ease)}
.sw.on{background:var(--accent);border-color:var(--text)}
.sw.on .knob{transform:translateX(24px);background:var(--panel)}
.sw:not(.on):hover .knob{transform:scale(1.06)}
.sw.on:hover .knob{transform:translateX(24px) scale(1.06)}
.field-block{margin-top:16px}
.field-label{margin:0 0 8px;color:var(--muted);font-size:10px;font-weight:820;letter-spacing:.13em}
.seg{display:flex;flex-wrap:nowrap;gap:5px;padding:5px;border:1px solid var(--line-soft);border-radius:10px;background:var(--panel-2)}
.seg button{position:relative;flex:1 1 0;min-width:0;min-height:40px;padding:9px 8px 12px;border:0;border-radius:8px;background:transparent;color:#9a9fac;font-size:10.5px;font-weight:820;letter-spacing:.04em;cursor:pointer;transition:background var(--speed) var(--ease),color var(--speed) var(--ease)}
.seg button::after{content:"";position:absolute;left:26%;right:26%;bottom:4px;height:2px;border-radius:2px;background:transparent}
.seg button:hover{color:var(--text);background:var(--panel)}
.seg button.on{color:#ffffff;background:var(--accent)}
.seg button.on::after{background:var(--panel)}
.sl{margin:13px 0 2px}
.slhead{display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:5px}
.slhead .lab{font-size:12.5px;font-weight:620;color:#e8e9f0}
.slhead .val{display:inline-flex;align-items:center;justify-content:center;min-width:0;padding:4px 10px;border-radius:999px;background:#353a48;color:var(--text);font-family:var(--mono);font-size:11px;font-weight:780;font-variant-numeric:tabular-nums;transition:transform var(--speed) var(--ease)}
.slhead .val.pulse{animation:valPulse .22s var(--ease)}
@keyframes valPulse{50%{transform:translateY(-1px) scale(1.04)}}
input[type=range]{appearance:none;-webkit-appearance:none;width:100%;height:22px;margin:0;cursor:pointer;background:transparent}
input[type=range]::-webkit-slider-runnable-track{height:5px;border-radius:999px;background:linear-gradient(90deg,#5cc8a0 0%,#5cc8a0 var(--fill,50%),#3d4250 var(--fill,50%),#3d4250 100%)}
input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;width:18px;height:18px;margin-top:-6px;border:4px solid var(--accent);border-radius:50%;background:var(--panel)}
input[type=range]::-moz-range-track{height:5px;border:0;border-radius:999px;background:#3d4250}
input[type=range]::-moz-range-progress{height:5px;border-radius:999px;background:var(--accent)}
input[type=range]::-moz-range-thumb{width:14px;height:14px;border:4px solid var(--accent);border-radius:50%;background:var(--panel)}
.actions{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:9px}
.btn{position:relative;overflow:hidden;min-width:0;min-height:46px;padding:10px 13px;display:inline-flex;align-items:center;justify-content:center;border:1px solid var(--line-soft);border-radius:12px;background:var(--panel-2);color:#e8e9f0;font-size:10.5px;font-weight:820;letter-spacing:.05em;cursor:pointer;transition:background var(--speed) var(--ease),color var(--speed) var(--ease),transform var(--speed) var(--ease)}
.btn:hover{background:var(--accent);color:#ffffff;transform:translateY(-1px)}
.btn:active{transform:scale(.98)}
.btn.go{background:var(--accent);border-color:var(--text);color:#ffffff;box-shadow:0 6px 16px rgba(232,233,240,.10)}
.btn.go:hover{background:#49a985;color:#fff}
.btn.on{background:var(--accent);border-color:var(--text);color:#ffffff}
.btn.danger{background:var(--panel);color:var(--text)}
.btn>i{margin-right:6px;opacity:.9}
.risk{display:inline-block;margin-left:5px;padding:3px 7px;border-radius:6px;background:var(--accent);color:#ffffff;font-size:9px;font-weight:900;letter-spacing:.07em}
.act-cell{position:relative;min-width:0}
.act-cell .btn{width:100%}
.act-cell.risk-cell .btn{padding-right:68px}
.act-cell .risk{position:absolute;right:6px;top:50%;transform:translateY(-50%);margin-left:0;pointer-events:none}
.color-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0 24px}
.colorrow{min-height:46px;display:flex;align-items:center;justify-content:space-between;gap:10px;border-bottom:1px solid var(--line-soft)}
.colorrow .lab{font-size:12.5px;font-weight:620;color:#e8e9f0}
input[type=color]{appearance:none;-webkit-appearance:none;width:38px;height:28px;padding:3px;border:1px solid var(--line);border-radius:8px;background:var(--panel);cursor:pointer}
input[type=color]::-webkit-color-swatch-wrapper{padding:0}
input[type=color]::-webkit-color-swatch{border:0;border-radius:4px}
input[type=color]::-moz-color-swatch{border:0;border-radius:4px}
.inline-meta{display:flex;justify-content:space-between;align-items:center;gap:10px;margin-top:12px;padding-top:10px;border-top:1px solid var(--line-soft);color:var(--muted);font-size:10px;font-weight:800;letter-spacing:.08em}
.inline-meta b{color:var(--text);font-family:var(--mono);font-size:11px;padding:3px 8px;border-radius:999px;background:#353a48}
.inline-status{min-height:38px;margin-top:14px;padding:10px 12px;border:1px solid var(--line-soft);border-radius:9px;background:var(--panel-2);color:#a0a4b3;font-family:var(--mono);font-size:11px}
.connbox{padding:16px;border:1px solid var(--line-soft);border-radius:12px;background:var(--panel-2)}
.connbox .lab{font-size:10px;font-weight:820;letter-spacing:.12em;color:#b8bcc9}
.cmdform{display:flex;gap:9px;margin-top:10px}
.cmdform input,.grid3 input,input[data-pseq],input[data-unlockclass]{min-width:0;width:100%;height:42px;padding:0 12px;border:1px solid var(--line-soft);border-radius:10px;background:var(--panel);color:var(--text);font-size:13px;outline:0}
.cmdform input:focus,.grid3 input:focus{border-color:rgba(92,200,160,.24)}
input[data-pseq],input[data-unlockclass]{width:120px;height:36px;font-family:var(--mono);font-size:12px;text-align:center}
input[data-pseq]::-webkit-inner-spin-button,input[data-pseq]::-webkit-outer-spin-button,input[data-unlockclass]::-webkit-inner-spin-button,input[data-unlockclass]::-webkit-outer-spin-button{-webkit-appearance:none;margin:0}
input[data-pseq],input[data-unlockclass]{-moz-appearance:textfield}
[data-pseqwrap]{display:inline-flex;align-items:center;gap:10px}
[data-pseqwrap][hidden]{display:none}
#renameName{width:100%;height:46px;padding:0 14px;border:1px solid var(--line-soft);border-radius:12px;background:var(--panel);color:var(--text);font-size:13px;outline:0}
#renameName:focus{border-color:rgba(92,200,160,.24)}
.cmdform button{flex:0 0 auto;width:auto;margin:0}
.kv{min-height:42px;display:flex;align-items:center;justify-content:space-between;gap:10px;border-bottom:1px solid var(--line-soft)}
.kv:last-child{border-bottom:0}
.kv span{color:#9a9fac;font-size:12px}
.kv b{color:var(--text);font-family:var(--mono);font-size:11px;text-align:right;overflow-wrap:anywhere}
.grid3{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:9px;margin:3px 0 9px}
.dbglist{max-height:440px;overflow:auto;scrollbar-color:rgba(232,233,240,.12) transparent;scrollbar-width:thin}
.dbgrow{display:grid;grid-template-columns:1.5fr .6fr .7fr .8fr .8fr .8fr;gap:10px;min-width:600px;padding:11px 9px;border-radius:10px;font-size:11px;font-family:var(--mono);color:#b8bcc9}
.dbgrow:hover{background:#2e323e}
.dbgrow.dbghead{position:sticky;top:0;background:var(--panel-2);color:#9a9fac;font-size:10px;font-weight:820;letter-spacing:.08em;backdrop-filter:blur(8px)}
.last{margin-top:11px;color:#9a9fac;font-family:var(--mono);font-size:10px;overflow-wrap:anywhere}
.toasts{position:fixed;right:18px;top:18px;z-index:60;display:flex;flex-direction:column;align-items:flex-end;gap:8px;pointer-events:none}
.toast{min-width:260px;max-width:400px;display:flex;align-items:center;gap:11px;padding:14px 16px;border:1px solid var(--line);border-radius:11px;background:var(--panel);color:var(--text);font-size:12px;font-weight:650;box-shadow:0 18px 42px rgba(232,233,240,.12);animation:toastIn .3s var(--ease) both}
.toast i{flex:0 0 auto;font-size:15px;color:var(--text)}
.toast.out{animation:toastOut .25s var(--ease) forwards}
@keyframes toastIn{from{opacity:0;transform:translateX(28px) scale(.97)}to{opacity:1;transform:none}}
@keyframes toastOut{to{opacity:0;transform:translateX(18px) scale(.97)}}
.card.hidden{display:none}
.session-mark,.live-mark{flex:0 0 auto;display:inline-flex;align-items:center;gap:9px;padding:7px 12px;border:1px solid var(--line-soft);border-radius:999px;background:var(--panel-2);color:#a0a4b3;font-family:var(--mono);font-size:10px;font-weight:780;letter-spacing:.06em}
.session-mark i,.live-mark i{font-size:12px;line-height:1;color:var(--text)}
.session-mark.live,.live-mark.live{color:var(--text);background:#353a48;border-color:var(--line)}
.session-mark.bad,.live-mark.bad{color:var(--text)}
.live-card{grid-column:1/-1}
.live-grid{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:9px}
.live-tile{min-width:0;min-height:82px;padding:14px;border:1px solid var(--line-soft);border-radius:13px;background:var(--panel-2);display:flex;flex-direction:column;justify-content:space-between;gap:9px}
.live-tile span{display:flex;align-items:center;gap:9px;color:#9a9fac;font-size:9px;font-weight:820;letter-spacing:.12em}
.live-tile i{color:var(--text);font-size:12px}
.live-tile b{color:var(--text);font-family:var(--mono);font-size:15px;font-variant-numeric:tabular-nums}
.dot{display:inline-block;width:8px;height:8px;border-radius:50%;background:var(--accent)}
.dot.off{background:#454b5b}
.dashboard-grid{grid-template-columns:1fr}
.game-card{display:grid;grid-template-columns:1fr}
.game-card .actions{grid-template-columns:repeat(3,minmax(0,1fr))}
button,input{max-width:100%}
button{overflow-wrap:anywhere}
*:focus-visible{outline:2px solid rgba(92,200,160,.28);outline-offset:2px}
::-webkit-scrollbar{width:9px;height:9px}
::-webkit-scrollbar-track{background:transparent}
::-webkit-scrollbar-thumb{background:rgba(28,28,35,.12);border:2px solid transparent;border-radius:999px;background-clip:padding-box}
@media(max-width:1100px){.main{padding-left:22px;padding-right:22px}.grid{gap:13px}.live-grid{grid-template-columns:repeat(3,minmax(0,1fr))}}
@media(max-width:900px){.app{display:block}.side{position:static;width:100%;height:auto;padding:12px 14px;border-right:0;border-bottom:1px solid var(--line-soft);overflow:visible}.brand{grid-template-columns:38px 1fr;padding:6px}.brandlogo{width:38px;height:38px}.nav{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:5px}.navbtn{justify-content:center;text-align:center;padding:8px 5px;min-height:40px;font-size:10px}.main{width:100%;padding:16px 14px 50px}.top{padding:13px}.top h1{font-size:19px}}
@media(max-width:620px){.main{padding-left:10px;padding-right:10px}.top{align-items:flex-start}.pills{justify-content:flex-start}.grid{grid-template-columns:minmax(0,1fr);gap:13px}.card{padding:14px;border-radius:14px}.card.full{grid-column:auto}.toggle-grid,.color-grid{grid-template-columns:minmax(0,1fr)}.actions,.game-card .actions{grid-template-columns:minmax(0,1fr)}.live-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.live-tile{min-height:64px;padding:10px}.toolmeta{display:none}.cmdform{flex-wrap:wrap}.cmdform input{flex:1 1 140px}.cmdform button{flex:1 1 100px;max-width:none}.seg button{font-size:10px;padding:7px 5px}}
@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important;scroll-behavior:auto!important}}
"""
JS = """
var KEYS=['esp','box','trace','counter','name','hp','dist','fovring','norecoil','nospread','fastreload','dmgon','atk','friendlyFire','respawn','hole','psizeon','speedon','milkflash','bottleauto','bodyshoton','skilldmgon','aifreeze','fadeenemy','freebuy','freeunlock','automatch','infiniteJump','tpbtn','kbtn'];
var TOGGLES=KEYS.concat(['aim']);
var TITLES={overview:['Dashboard','Session control and live game state.'],esp:['Visuals','Overlay geometry, filters, and readability.'],aim:['Combat','Targeting logic, activation, and tracking.'],gun:['Arsenal','Weapon handling and player state controls.'],tools:['Kit','Combat utilities, match flow, and packet actions.'],ui:['Appearance','Overlay palette and color mapping.'],sys:['System','Device connection and raw command access.'],debug:['Debug','Runtime state and coordinate tools.']};
function esc(s){ return String(s).replace(/[&<>"']/g, function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]; }); }
function utf8Hex(v){ var s=String(v==null?'':v), h='';
  if(typeof TextEncoder!=='undefined'){ var b=new TextEncoder().encode(s); for(var i=0;i<b.length;i++) h+=('0'+b[i].toString(16)).slice(-2); return h; }
  var raw=unescape(encodeURIComponent(s)); for(var j=0;j<raw.length;j++) h+=('0'+raw.charCodeAt(j).toString(16)).slice(-2); return h; }
(function(){
  var m=document.querySelector('.main');
  ['ui','sys','debug'].forEach(function(v){
    var e=document.getElementById('view-'+v);
    if(e && m && e.parentElement!==m) m.appendChild(e);
  });
})();
function show(v){
  document.querySelectorAll('.view').forEach(function(e){ e.classList.toggle('on', e.id==='view-'+v); });
  document.querySelectorAll('.navbtn').forEach(function(e){ e.classList.toggle('on', e.dataset.view===v); });
  var _sb=document.getElementById('searchBox');
  if(!_sb || !_sb.value.trim()){
    document.querySelectorAll('.card.hidden').forEach(function(c){ c.classList.remove('hidden'); });
  }
  var t=TITLES[v]||['',''];
  document.getElementById('viewTitle').textContent=t[0];
  var sub=document.getElementById('viewSub'); if(sub) sub.textContent=t[1];
  try{ window.scrollTo(0,0); }catch(_e){}
}
async function call(c){ try{ await fetch('/send?cmd='+encodeURIComponent(c)); }catch(e){} await refresh(); }
async function refresh(){
  var s; try{ s=await (await fetch('/state')).json(); }catch(e){ return; }
  window._panelState=s;
  if(s.rename && s.rename.at && s.rename.at!==window._renameAt){
    if(window._renameAt){
      toast(s.rename.err ? ('Rename failed: '+s.rename.err) : ('Rename sent · '+s.rename.bytes+' bytes · mode '+s.rename.mode));
    }
    window._renameAt=s.rename.at;
  }
  TOGGLES.forEach(function(k){
    var state=(k==='aim') ? !!(s.aim&&s.aim.on) : !!s[k];
    document.querySelectorAll('[data-toggle="'+k+'"]').forEach(function(b){
      b.classList.toggle('on', state); b.setAttribute('aria-pressed',state?'true':'false');
    });
  });
  var af=s.aim||{};
  var RANGE_FMT=window.RANGE_FMT||{};
  function setRange(id, get, fmt){ var el=document.querySelector('input[data-range="'+id+'"]'); var val=get();
    if(fmt) RANGE_FMT[id]=fmt; else fmt=RANGE_FMT[id];
    var dragging = el && document.activeElement===el;
    if(el && !dragging){
      var next=String(val);
      if(el.value!==next) el.value=next;
      var pp=((el.value-el.min)/((el.max-el.min)||1))*100, fill=pp+'%';
      if(el.style.getPropertyValue('--fill')!==fill) el.style.setProperty('--fill',fill);
    }
    var o=document.getElementById('v_'+id), text=(fmt?fmt(val):val);
    if(o && !dragging && o.textContent!==String(text)) o.textContent=text; }
  setRange('fov', function(){return af.fov;}, function(v){return Math.round(v);});
  setRange('aimspeed', function(){return af.speed;}, function(v){return Number(v).toFixed(2);});
  setRange('boxscale', function(){return s.boxscale;}, function(v){return Number(v).toFixed(2);});
  setRange('charh', function(){return s.charh;}, function(v){return Number(v).toFixed(1);});
  setRange('framew', function(){return s.frameW;}, function(v){return Number(v).toFixed(1);});
  setRange('tracew', function(){return s.traceW;}, function(v){return Number(v).toFixed(1);});
  setRange('fovw', function(){return s.fovW;}, function(v){return Number(v).toFixed(1);});
  setRange('linea', function(){return s.lineA;}, function(v){return Math.round(v*100)+'%';});
  setRange('boxfa', function(){return s.boxfillA;}, function(v){return Math.round(v*100)+'%';});
  setRange('barh', function(){return s.barH;}, function(v){return Math.round(v)+'px';});
  setRange('barfs', function(){return s.barFS;}, function(v){return Math.round(v)+'px';});
  setRange('bara', function(){return s.barA;}, function(v){return Math.round(v*100)+'%';});
  setRange('headshot', function(){return s.headshot;}, function(v){return Number(v).toFixed(1)+'x';});
  setRange('bodyshot', function(){return s.bodyshot;}, function(v){return Number(v).toFixed(2)+'x';});
  setRange('skilldmg', function(){return s.skilldmg;}, function(v){return Number(v).toFixed(2)+'x';});
  setRange('reloadrate', function(){return s.reloadrate;}, function(v){return Math.round(v)+'x';});
  setRange('atkdist', function(){return s.atkdist;}, function(v){return Math.round(v)+'m';});
  setRange('fadealpha', function(){return s.fadealpha;}, function(v){return Math.round(v*100)+'%';});
  setRange('kickslot', function(){return s.kickSlot;}, function(v){return 'Slot '+Math.round(v);});
  setRange('knockforce', function(){return s.knockforce;}, function(v){return Number(v).toFixed(1);});
  setRange('speedmult', function(){return s.speedmult;}, function(v){return Number(v).toFixed(2)+'x';});
  setRange('psize', function(){return s.size;}, function(v){return Number(v).toFixed(1)+'x';});
  setRange('aidist', function(){return af.dist;}, function(v){return Math.round(v)+'m';});
  setRange('ahp', function(){return af.hp;}, function(v){return Math.round(v)+' HP';});
  setRange('holed', function(){return s.holed;}, function(v){return Number(v).toFixed(1)+'m';});
  window.RANGE_FMT=RANGE_FMT;
  ['head','neck','body'].forEach(function(p){ var el=document.querySelector('[data-aimpart="'+p+'"]'); if(el) el.classList.toggle('on', af.part===p); });
  ['nearest','cross','lowhp'].forEach(function(t){ var el=document.querySelector('[data-aimtarget="'+t+'"]'); if(el) el.classList.toggle('on', af.target===t); });
  ['always','dist','hp'].forEach(function(w){ var el=document.querySelector('[data-aimwhen="'+w+'"]'); if(el) el.classList.toggle('on', af.when===w); });
  var lt=(s.dev&&s.dev.flags&&s.dev.flags.lastTarget)||null;
  var ast=document.getElementById('aimState');
  if(ast){ var txt='no target yet';
    if(lt) txt='Target: '+Math.round(lt.dist)+'m · offset'+lt.ang.toFixed(1)+'° · hp '+Math.round(lt.hp);
    ast.textContent=txt; }
  document.querySelectorAll('[data-team]').forEach(function(b){ b.classList.toggle('on', b.dataset.team===s.team); });
  var pt=s.packetTarget||'self';
  document.querySelectorAll('[data-ptarget]').forEach(function(b){ b.classList.toggle('on', b.dataset.ptarget===pt); });
  var kt=s.kbtnTarget||'near';
  document.querySelectorAll('[data-kbtntarget]').forEach(function(b){ b.classList.toggle('on', b.dataset.kbtntarget===kt); });
  var pw=document.querySelector('[data-pseqwrap]'); if(pw) pw.hidden=(pt!=='seq');
  var ps=document.querySelector('[data-pseq]'); if(ps && document.activeElement!==ps && String(ps.value)!==String(s.packetSeq||0)) ps.value=s.packetSeq||0;
  var ul=document.getElementById('unlockProgress'); if(ul){ var u=s.dev&&s.dev.unlock; ul.textContent=u&&u.at?((u.done||0)+'/'+(u.total||0)):'Idle'; }
  var tv=document.getElementById('teamVal'); if(tv) tv.textContent=s.team;
  var tv2=document.getElementById('teamValEsp'); if(tv2) tv2.textContent=s.team;
  var dv0=s.dev||{};
  var MODE_NAMES={0:'Assault',1:'Deathmatch',2:'Escort',3:'Capture',4:'Kill Devil',5:'Free For All',6:'Battle Royale',7:'Friendship',9:'Ice Bang',10:'Battle Royale',11:'Escort Night',12:'Single',13:'Village',15:'Bomb',16:'Museum Assault',17:'Escort Distance'};
  var mdv=document.getElementById('modeVal'); if(mdv){ var mo=(dv0.mode!=null?dv0.mode:'-'); mdv.textContent=(typeof mo==='number'?(MODE_NAMES[mo]||('Mode '+mo)):mo); }
  var d=s.dev||{};
  function set(id,txt,ok){ var el=document.getElementById(id); if(!el)return; el.textContent=txt;
    var chip=el.closest('.chip'); if(chip){ chip.style.borderColor=ok?'#7fc9a6':'#df8b81'; chip.style.color=ok?'#7fc9a6':'#df8b81'; } }
  var on=!!d.running;
  var cchip=document.getElementById('connChip'), cdot=document.getElementById('connDot'), ctxt=document.getElementById('connTxt');
  if(cchip){ cchip.classList.toggle('ok',on); cchip.classList.toggle('bad',!on); }
  if(cdot){ cdot.className='cdot'+(on?'':' off'); }
  if(ctxt){ ctxt.textContent = on ? ('Attached to game' + (s.pid ? (' · pid ' + s.pid) : '')) : 'Not attached'; }
  set('dv_online', on?'ONLINE':'OFFLINE', on);
  set('dv_match', d.inMatch?'IN MATCH':'LOBBY', !!d.inMatch);
  set('dv_users', (d.users!=null?d.users:'-'), (d.users||0)>0);
  set('dv_enemies', (d.enemies!=null?d.enemies:'-'), true);
  set('dv_team', ('team '+(d.team!=null?d.team:'-')), true);
  set('dv_cam', d.cam?'OK':'NO CAM', !!d.cam);
  var dot=document.getElementById('liveDot'); if(dot) dot.className='dot'+(on?'':' off');
  var sv=document.getElementById('sideState'); if(sv){
    sv.innerHTML='<i class="fa-solid '+(on?'fa-circle-check':'fa-circle-xmark')+'"></i>'+(on?'Connected':'Disconnected');
    sv.classList.toggle('live',on); sv.classList.toggle('bad',!on);
  }
  var lsm=document.getElementById('liveStateMark'); if(lsm){
    lsm.innerHTML='<i class="fa-solid '+(on?'fa-circle-check':'fa-circle-xmark')+'"></i>'+(on?'Live':'Waiting');
    lsm.classList.toggle('live',on); lsm.classList.toggle('bad',!on);
  }
  var lc=document.getElementById('lastCmd'); if(lc && s.last) lc.textContent=s.last;
  var fsm=d.fullscreen||'exact';
  var fsmEl=document.getElementById('fsMode'); if(fsmEl) fsmEl.textContent=fsm+'/'+(d.fullscreenDesign||'?')+' p'+(d.fullscreenPolicy!=null?d.fullscreenPolicy:'?')+' boot'+(d.fullscreenBoot||0);
  document.querySelectorAll('[data-fs]').forEach(function(b){ b.classList.toggle('on', b.dataset.fs===fsm || (fsm==='showall'&&b.dataset.fs==='off')); });
  var cols=s.colors||((s.dev&&s.dev.flags&&s.dev.flags.colors));
  if(cols){ ['box','boxfill','trace','counter','fov','bar','bartext'].forEach(function(k){ var el=document.querySelector('input[data-color="'+k+'"]');
    if(el && document.activeElement!==el) el.value=cols[k]; }); }
  var dv=s.device||{};
  var dip=document.getElementById('devIp'); if(dip && document.activeElement!==dip) dip.value=dv.ip||'';
  var dpo=document.getElementById('devPort'); if(dpo && document.activeElement!==dpo) dpo.value=dv.port||'';
  var ch=document.getElementById('connHost');
  if(ch && !/(Connecting|Connected|Error|Not found)/.test(ch.textContent)) ch.textContent='Device: '+(dv.ip||'-')+':'+(dv.port||'-');
  var dbg = (s.dev && s.dev.dbg) || {};
  var dself = dbg.self || null;
  window._dbgSelf = dself;
  var debugView=document.getElementById('view-debug');
  if(debugView && debugView.classList.contains('on')){
    function dbgTxt(id, txt){ var el=document.getElementById(id); if(el && el.textContent!==String(txt)) el.textContent=txt; }
    if (dself) {
      dbgTxt('dbgPos', dself.x.toFixed(1)+', '+dself.y.toFixed(1)+', '+dself.z.toFixed(1));
      dbgTxt('dbgHp', dself.hp);
      dbgTxt('dbgTeam', dself.team);
    } else { dbgTxt('dbgPos','-'); dbgTxt('dbgHp','-'); dbgTxt('dbgTeam','-'); }
    dbgTxt('dbgMap', ((s.dev && s.dev.map != null) ? s.dev.map : '-') + ' / ' + ((s.dev && s.dev.modeName) || '-'));
    var plist = dbg.plist || [];
    dbgTxt('dbgCount', plist.length);
    var dbox = document.getElementById('dbgPlayers');
    if(dbox){
      var sig=JSON.stringify(plist);
      if(sig!==window._dbgPlayersSignature){
        var html = '<div class="dbgrow dbghead"><span>Name</span><span>HP</span><span>Dist</span><span>X</span><span>Y</span><span>Z</span></div>';
        for (var i = 0; i < plist.length; i++) {
          var p = plist[i];
          html += '<div class="dbgrow"><span>'+esc(p.name || '?')+'</span><span>'+p.hp+'</span><span>'+
                  p.dist.toFixed(0)+'m</span><span>'+p.x.toFixed(0)+'</span><span>'+p.y.toFixed(0)+'</span><span>'+p.z.toFixed(0)+'</span></div>';
        }
        dbox.innerHTML=html;
        window._dbgPlayersSignature=sig;
      }
    }
  }
}
document.addEventListener('click',function(e){
  var t=e.target.closest('.navbtn'); if(t){ show(t.dataset.view); return; }
  t=e.target.closest('[data-toggle],[data-act],[data-team],[data-ptarget],[data-kbtntarget],[data-aimpart],[data-aimtarget],[data-aimwhen],[data-fs]'); if(!t) return;
  e.preventDefault();
  if(t.hasAttribute('data-toggle')){
    var k=t.getAttribute('data-toggle');
    window._togglePending=window._togglePending||{};
    if(window._togglePending[k]) return;
    window._togglePending[k]=true;
    var ps=window._panelState||{};
    var current=(k==='aim') ? !!(ps.aim&&ps.aim.on) :
      (ps[k]===undefined ? t.classList.contains('on') : !!ps[k]);
    var want=!current;
    notify(t.dataset.label||k, want);
    call(k+' '+(want?'on':'off')).finally(function(){ window._togglePending[k]=false; });
  }
  else if(t.hasAttribute('data-team')){ var tv=t.getAttribute('data-team'); notify('Target Filter', tv==='enemy'?'Enemies Only':'Everyone'); call('team '+tv); }
  else if(t.hasAttribute('data-ptarget')){ var pv=t.getAttribute('data-ptarget'); notify('Packet Target', pv); call('packettarget '+pv); }
  else if(t.hasAttribute('data-kbtntarget')){ var kv=t.getAttribute('data-kbtntarget'); notify('Knockback Target', kv); call('kbtntarget '+kv); }
  else if(t.hasAttribute('data-aimpart')){ var ap=t.getAttribute('data-aimpart'); notify('Aim Part', ap); call('aimpart '+ap); }
  else if(t.hasAttribute('data-aimtarget')){ var at=t.getAttribute('data-aimtarget'); notify('Aim Target', at); call('aimtarget '+at); }
  else if(t.hasAttribute('data-aimwhen')){ var aw=t.getAttribute('data-aimwhen'); notify('Aim When', aw); call('aimwhen '+aw); }
  else if(t.hasAttribute('data-fs')){ var fs=t.getAttribute('data-fs'); notify('Display', fs); call('fullscreen '+fs); }
  else if(t.hasAttribute('data-act')){
    var act=t.getAttribute('data-act');
    notify(t.dataset.label || t.textContent.trim() || act, null);
    var ks=document.getElementById('kitStatus'); if(ks) ks.textContent=act;
    if(act==='rename'){
      var input=document.getElementById('renameName');
      var name=input?(input.value||''):'';
      if(!name){ toast('Nickname is empty'); return; }
      var bytes=(typeof TextEncoder!=='undefined')?new TextEncoder().encode(name):null;
      if(!bytes){
        var raw=unescape(encodeURIComponent(name)); bytes=new Uint8Array(raw.length);
        for(var bi=0;bi<raw.length;bi++) bytes[bi]=raw.charCodeAt(bi)&0xff;
      }
      var hex=''; for(var bj=0;bj<bytes.length;bj++) hex+=('0'+bytes[bj].toString(16)).slice(-2);
      call('rename '+hex);
      if(ks) ks.textContent='Rename '+bytes.length+' bytes';
      return;
    }
    call(act);
  }
});
document.addEventListener('input',function(e){ var t=e.target.closest('[data-range]'); if(!t)return;
  var id=t.getAttribute('data-range'); var o=document.getElementById('v_'+id);
  var f=(window.RANGE_FMT||{})[id]; var v=parseFloat(t.value);
  if(o){ o.textContent=f?f(v):t.value; o.classList.remove('pulse'); void o.offsetWidth; o.classList.add('pulse'); }
  try { var p=((t.value-t.min)/((t.max-t.min)||1))*100; t.style.setProperty('--fill',p+'%'); } catch(err){}
});
document.addEventListener('change',function(e){ var t=e.target.closest('[data-range]'); if(!t)return;
  call(t.getAttribute('data-range')+' '+t.value); });
document.addEventListener('change',function(e){ var t=e.target.closest('[data-color]'); if(!t)return;
  call('color '+t.getAttribute('data-color')+' '+t.value); });
document.addEventListener('change',function(e){ var t=e.target.closest('[data-pseq]'); if(t){ call('packetseq '+t.value); return; }
  });
function bindConnect(){
  var bc=document.getElementById('btnConnect'), ba=document.getElementById('btnAuto');
  if(bc) bc.addEventListener('click',function(){
    var ip=(document.getElementById('devIp').value||'').trim();
    var port=(document.getElementById('devPort').value||'').trim();
    var ch=document.getElementById('connHost'); if(ch) ch.textContent='Connecting '+ip+':'+port+'…';
    fetch('/connect?ip='+encodeURIComponent(ip)+'&port='+encodeURIComponent(port)).then(function(r){return r.json();}).then(function(j){
      if(ch) ch.textContent=j.ok?('Connected: '+j.host):('Error: '+(j.err||'unreachable'));
      refresh();
    }).catch(function(e){ if(ch) ch.textContent='Connection error: '+e; });
  });
  if(ba) ba.addEventListener('click',function(){
    var ch=document.getElementById('connHost'); if(ch) ch.textContent='Scanning the network for frida-server…';
    fetch('/autodetect').then(function(r){return r.json();}).then(function(j){
      if(!j.ok){ if(ch) ch.textContent='No frida-server found on the network.'; return; }
      document.getElementById('devIp').value=j.ip; document.getElementById('devPort').value=j.port;
      if(ch) ch.textContent='Found '+j.ip+':'+j.port+' · connecting…';
      fetch('/connect?ip='+encodeURIComponent(j.ip)+'&port='+encodeURIComponent(j.port)).then(function(r){return r.json();}).then(function(k){
        if(ch) ch.textContent=k.ok?('Connected: '+k.host):('Error: '+(k.err||k.host));
        refresh();
      });
    }).catch(function(e){ if(ch) ch.textContent='Scan error: '+e; });
  });
}
bindConnect();
setTimeout(function(){ var dip=document.getElementById('devIp'); if(dip && !(dip.value||'').trim()){ var ba=document.getElementById('btnAuto'); if(ba) ba.click(); } }, 300);
(function(){
  var bGet=document.getElementById('btnTpGet'), bTp=document.getElementById('btnTp');
  if(bGet) bGet.addEventListener('click',function(){
    var d=window._dbgSelf; if(!d) return;
    document.getElementById('tpX').value=d.x.toFixed(2);
    document.getElementById('tpY').value=d.y.toFixed(2);
    document.getElementById('tpZ').value=d.z.toFixed(2);
  });
  if(bTp) bTp.addEventListener('click',function(){
    var x=parseFloat(document.getElementById('tpX').value);
    var y=parseFloat(document.getElementById('tpY').value);
    var z=parseFloat(document.getElementById('tpZ').value);
    if(!isFinite(x)||!isFinite(y)||!isFinite(z)) return;
    call('tp '+x+' '+y+' '+z);
  });
})();

(function(){ document.querySelectorAll('input[type=range]').forEach(function(r){
  try { var p=((r.value-r.min)/((r.max-r.min)||1))*100; r.style.setProperty('--fill',p+'%'); } catch(e){}
}); })();
function toast(msg, kind){
  var box=document.getElementById('toasts'); if(!box){ box=document.createElement('div'); box.id='toasts'; box.className='toasts'; document.body.appendChild(box); }
  var k=kind||'info';
  var t=document.createElement('div'); t.className='toast '+k;
  var icon=document.createElement('i'); icon.className='fa-solid '+(k==='ok'?'fa-circle-check':k==='off'?'fa-circle-xmark':'fa-circle-info');
  var body=document.createElement('span'); body.textContent=msg;
  t.appendChild(icon); t.appendChild(body); box.prepend(t);
  while(box.children.length>5){ box.lastElementChild.remove(); }
  setTimeout(function(){ t.classList.add('out'); setTimeout(function(){ t.remove(); },300); },2100);
}
function notify(label, state){
  if(state===null || state===undefined){ toast(label,'info'); return; }
  toast(label+' · '+(state?'ON':'OFF'), state?'ok':'off');
}
var sb=document.getElementById('searchBox');
if(sb) sb.addEventListener('input',function(){
  var q=sb.value.trim().toLowerCase();
  if(q){
    var target=null;
    document.querySelectorAll('.view').forEach(function(v){
      if(!target && v.textContent.toLowerCase().indexOf(q)>=0) target=v.id.replace('view-','');
    });
    if(target){ var nb=document.querySelector('.navbtn[data-view="'+target+'"]'); if(nb) nb.click(); }
  }
  document.querySelectorAll('.view.on .card').forEach(function(c){
    c.classList.toggle('hidden', q.length>0 && c.textContent.toLowerCase().indexOf(q)<0);
  });
});
var origRefresh=refresh;
var refreshBusy=false;
refresh=async function(){
  if(refreshBusy) return;
  refreshBusy=true;
  try{
    await origRefresh();
    var seen=Object.create(null), n=0;
    document.querySelectorAll('.sw[data-toggle].on').forEach(function(b){ var k=b.getAttribute('data-toggle'); if(!seen[k]){ seen[k]=true; n++; } });
    var av=document.getElementById('activeVal'); if(av && av.textContent!==String(n)) av.textContent=n;
  }finally{ refreshBusy=false; }
};
var pollTimer=0;
function scheduleStatePoll(delay){
  if(pollTimer) clearTimeout(pollTimer);
  pollTimer=setTimeout(async function(){
    if(!document.hidden) await refresh();
    scheduleStatePoll(document.hidden?1800:1200);
  },delay);
}
document.addEventListener('visibilitychange',function(){
  if(!document.hidden){ refresh(); scheduleStatePoll(1200); }
});
scheduleStatePoll(120);
"""


def sw(label, key, desc="", on=None, risk=False):
    if on is None:
        on = S[key]
    lab = label + (' <span class="risk">BAN RISK</span>' if risk else '')
    safe_label = html.escape(label, quote=True)
    safe_key = html.escape(key, quote=True)
    return '''<div class=\"row\"><span class=\"lab\">%s</span>\n      <button type=\"button\" class=\"sw %s\" data-toggle=\"%s\" data-label=\"%s\" aria-label=\"%s\" aria-pressed=\"%s\"><span class=\"knob\"></span></button></div>''' % (
        lab, "on" if on else "", safe_key, safe_label, safe_label, "true" if on else "false")

def slider(label, id, val, minv, maxv, step, fmt="%.2f"):
    return '''<div class="sl"><div class="slhead"><span class="lab">%s</span>
      <span class="val" id="v_%s">%s</span></div>
      <input type="range" min="%s" max="%s" step="%s" value="%s" data-range="%s"/></div>''' % (
        label, id, fmt % val if "%" in fmt else fmt.format(val), minv, maxv, step, val, id)


def decorate_icons(page):
    icons = {
        'Display': 'fa-display',
        'Size &amp; Stroke': 'fa-ruler-combined',
        'Nametag Bar': 'fa-chart-simple',
        'Aim Control': 'fa-crosshairs',
        'Targeting': 'fa-bullseye',
        'Weapon': 'fa-gun',
        'Player': 'fa-user',
        'Combat Pro': 'fa-bolt',
        'Match Flow': 'fa-rotate',
        'Packet Kit': 'fa-code',
        'Packet Lab': 'fa-flask',
        'Floating Buttons': 'fa-hand-pointer',
        'Identity': 'fa-id-card',
        'Claims &amp; Target Lock': 'fa-gift',
        'Overlay Colors': 'fa-palette',
        'Device': 'fa-mobile-screen',
        'Command': 'fa-terminal',
        'Local Player': 'fa-user',
        'Teleport': 'fa-location-arrow',
        'Players': 'fa-users',
    }
    return page


def render():
    A = S['aim']

    overview = '''<section class="view on" id="view-overview"><div class="grid dashboard-grid">
      <div class="card game-card">
        <div class="cardhead"><h2>Game</h2><span class="session-mark bad" id="sideState"><i class="fa-solid fa-circle-xmark"></i>Disconnected</span></div>
        <div class="actions">
          <button class="btn go" data-act="launch" type="button"><i class="fa-solid fa-play"></i>Launch Game</button>
          <button class="btn" data-act="attach" type="button"><i class="fa-solid fa-link"></i>Attach Game</button>
          <button class="btn" data-act="restart" type="button"><i class="fa-solid fa-rotate-right"></i>Rebuild &amp; Restart</button>
          <button class="btn danger" data-act="kill" type="button"><i class="fa-solid fa-power-off"></i>Kill Game</button>
        </div>
      </div>
    </div></section>'''

    esp = '''<section class="view" id="view-esp"><div class="grid">
      <div class="card full">
        <h2>Display</h2>
        <div class="toggle-grid">
          %s%s%s%s%s%s%s
        </div>
        <div class="field-block">
          <div class="field-label">Target Filter</div>
          <div class="seg">
            <button data-team="enemy" class="%s">Enemies Only</button>
            <button data-team="all" class="%s">Everyone</button>
          </div>
        </div>
        <div class="inline-meta"><span>Current filter</span><b id="teamValEsp">%s</b></div>
      </div>
      <div class="card">
        <h2>Size &amp; Stroke</h2>
        %s%s%s%s%s%s%s
      </div>
      <div class="card">
        <h2>Nametag Bar</h2>
        %s%s%s
      </div>
    </div></section>''' % (
        sw("Master Overlay", "esp"),
        sw("Player Frames", "box"),
        sw("Tracers", "trace"),
        sw("Enemy Counter", "counter"),
        sw("Nametags", "name"),
        sw("Show Health", "hp"),
        sw("Distance", "dist"),
        "on" if S['team'] == 'enemy' else "",
        "on" if S['team'] == 'all' else "",
        S['team'],
        slider("Frame Scale", "boxscale", S['boxscale'], 0.3, 4, 0.05),
        slider("Character Height", "charh", S['charh'], 1, 15, 0.1, "%.1f"),
        slider("Frame Width", "framew", S['frameW'], 0.5, 8, 0.5),
        slider("Tracer Width", "tracew", S['traceW'], 0.5, 8, 0.5),
        slider("FOV Ring Width", "fovw", S['fovW'], 0.5, 8, 0.5),
        slider("Line Opacity", "linea", S['lineA'], 0.05, 1, 0.05),
        slider("Box Fill Opacity", "boxfa", S['boxfillA'], 0.02, 1, 0.05),
        slider("Bar Height", "barh", S['barH'], 8, 30, 1, "%.0f"),
        slider("Bar Text Size", "barfs", S['barFS'], 8, 16, 1, "%.0f"),
        slider("Bar Opacity", "bara", S['barA'], 0.1, 1, 0.05))

    aim = '''<section class="view" id="view-aim"><div class="grid">
      <div class="card">
        <h2>Aim Control</h2>
        %s%s
        %s%s
        <div class="inline-status" id="aimState">No target</div>
      </div>
      <div class="card">
        <h2>Targeting</h2>
        <div class="field-block">
          <div class="field-label">Target Part</div>
          <div class="seg">
            <button data-aimpart="head" class="%s">Head</button>
            <button data-aimpart="neck" class="%s">Neck</button>
            <button data-aimpart="body" class="%s">Body</button>
          </div>
        </div>
        <div class="field-block">
          <div class="field-label">Priority</div>
          <div class="seg">
            <button data-aimtarget="nearest" class="%s">Nearest</button>
            <button data-aimtarget="cross" class="%s">Crosshair</button>
            <button data-aimtarget="lowhp" class="%s">Low HP</button>
          </div>
        </div>
        <div class="field-block">
          <div class="field-label">Activation</div>
          <div class="seg">
            <button data-aimwhen="always" class="%s">Always</button>
            <button data-aimwhen="dist" class="%s">Distance</button>
            <button data-aimwhen="hp" class="%s">HP</button>
          </div>
        </div>
        %s%s
      </div>
    </div></section>''' % (
        sw("Aimbot", "aim", on=A['on']),
        sw("FOV Ring", "fovring", on=S['fovring']),
        slider("Field of View", "fov", A['fov'], 1, 180, 1, "%.0f"),
        slider("Aim Speed", "aimspeed", A['speed'], 0.05, 1, 0.01),
        "on" if A['part'] == 'head' else "",
        "on" if A['part'] == 'neck' else "",
        "on" if A['part'] == 'body' else "",
        "on" if A['target'] == 'nearest' else "",
        "on" if A['target'] == 'cross' else "",
        "on" if A['target'] == 'lowhp' else "",
        "on" if A['when'] == 'always' else "",
        "on" if A['when'] == 'dist' else "",
        "on" if A['when'] == 'hp' else "",
        slider("Max Distance", "aidist", A['dist'], 1, 500, 1, "%.0f"),
        slider("HP Threshold", "ahp", A['hp'], 0, 200, 1, "%.0f"))

    gun = '''<section class="view" id="view-gun"><div class="grid">
      <div class="card">
        <h2>Weapon</h2>
        <div class="toggle-grid">
          %s%s%s%s%s%s%s
        </div>
        <button class="btn" data-act="milkfire" style="width:100%%;margin-top:14px">Fire Milk Now</button>
      </div>
      <div class="card">
        <h2>Player</h2>
        %s%s%s%s%s%s%s%s%s
      </div>
    </div></section>''' % (
        sw("No Recoil", "norecoil"),
        sw("No Spread", "nospread"),
        sw("Fast Reload", "fastreload"),
        sw("Milk Collect", "milkflash"),
        sw("Free Attack", "atk"),
        sw("Friendly Fire", "friendlyFire"),
        sw("Auto Respawn", "respawn"),
        sw("Infinite Jump", "infiniteJump"),
        sw("Blackhole", "hole", risk=True),
        slider("Pull Distance", "holed", S['holed'], 0.3, 20, 0.1, "%.1f"),
        sw("Resize Players", "psizeon"),
        slider("Player Size", "psize", S['size'], 0.2, 10, 0.1, "%.1f"),
        sw("Speed Hack", "speedon"),
        slider("Speed Multiplier", "speedmult", S['speedmult'], 1.0, 8.0, 0.05, "%.2f"),
        sw("Damage Boost", "dmgon", risk=True),
        slider("Damage Multiplier", "headshot", S['headshot'], 0, 10, 0.1, "%.1f"))

    tools = '''<section class="view" id="view-tools"><div class="grid">
      <div class="card full">
        <h2>Server Unlock</h2>
        <button class="btn go" data-act="unlockall" type="button" style="width:100%%;margin-top:10px">Unlock All · Server</button>
      </div>
      <div class="card">
        <h2>Combat Pro</h2>
        <div class="toggle-grid">%s%s%s%s%s</div>
        %s%s%s%s%s
      </div>
      <div class="card">
        <h2>Match Flow</h2>
        <div class="toggle-grid">%s%s%s%s</div>
        <div class="actions">
          <button class="btn go" data-act="joinmatch" type="button">Join Match</button>
          <button class="btn" data-act="matchready" type="button">Match Ready</button>
          <button class="btn danger" data-act="leavematch" type="button">Leave Match</button>
        </div>
        <button class="btn" data-act="kicknow" type="button" style="width:100%%;margin-top:10px">Kick Slot</button>
      </div>
      <div class="card">
        <h2>Packet Kit</h2>
        <div class="seg" style="margin-bottom:10px">
          <button class="btn" data-ptarget="self" type="button">Self</button>
          <button class="btn" data-ptarget="lock" type="button">Locked</button>
          <button class="btn" data-ptarget="near" type="button">Nearest</button>
          <button class="btn" data-ptarget="seq" type="button">Seq</button>
          <button class="btn go" data-ptarget="all" type="button">All</button>
        </div>
        <div class="inline-meta"><span data-pseqwrap hidden><span>Target seq</span><input type="number" min="0" max="4294967295" step="1" data-pseq value="%s" title="Player seq used when target mode is Seq"/></span></div>
        <div class="actions">
          <button class="btn go" data-act="throwgrenade" type="button">Throw Grenade</button>
          <button class="btn" data-act="totembuff" type="button">Totem Buff</button>
          <button class="btn" data-act="totemclear" type="button">Totem Clear</button>
          <button class="btn" data-act="electric" type="button">Electric</button>
          <button class="btn" data-act="khaos" type="button">Khaos</button>
          <button class="btn" data-act="octobber" type="button">Octobber</button>
          <div class="act-cell risk-cell"><button class="btn" data-act="explosion" type="button">Explosion 9999</button><span class="risk">BAN RISK</span></div>
          <button class="btn" data-act="bottlefire" type="button">Bottle Fire</button>
          <button class="btn" data-act="jump" type="button">Jump Packet</button>
          <button class="btn" data-act="syncmove" type="button">Sync Move</button>
          <button class="btn" data-act="syncjump" type="button">Sync Jump</button>
          <button class="btn" data-act="instantrespawn" type="button">Respawn Packet</button>
          <button class="btn" data-act="callthrow" type="button">Call Throw</button>
          <button class="btn" data-act="clancreate" type="button">Clan Create</button>
          <button class="btn" data-act="rawfloat" type="button">Raw Float</button>
          <button class="btn" data-act="rawstring" type="button">Raw String</button>
        </div>
        %s
        <button class="btn" data-act="knockback" type="button" style="width:100%%;margin-top:10px">Knockback</button>
      </div>
      <div class="card">
        <h2>Packet Lab</h2>
        <div class="actions">
          <button class="btn" data-act="inviteuser" type="button">Invite User</button>
          <button class="btn" data-act="followtown" type="button">Follow Town</button>
          <button class="btn" data-act="inviteteam" type="button">Invite Team</button>
          <button class="btn" data-act="falltown" type="button">Fall Town</button>
          <div class="act-cell risk-cell"><button class="btn" data-act="healsnail" type="button">Heal Snail</button><span class="risk">BAN RISK</span></div>
          <div class="act-cell risk-cell"><button class="btn" data-act="hitsnail" type="button">Hit Snail</button><span class="risk">BAN RISK</span></div>
          <div class="act-cell risk-cell"><button class="btn" data-act="hitdevil" type="button">Hit Kill Devil</button><span class="risk">BAN RISK</span></div>
          <div class="act-cell risk-cell"><button class="btn" data-act="totemspawn" type="button">Spawn Totem</button><span class="risk">BAN RISK</span></div>
        </div>
      </div>
      <div class="card">
        <h2>Floating Buttons</h2>
        <div class="toggle-grid">%s%s</div>
        <div class="field-block">
          <div class="field-label">Knockback Target</div>
          <div class="seg">
            <button data-kbtntarget="near" class="%s">Nearest</button>
            <button data-kbtntarget="all" class="%s">All</button>
          </div>
        </div>
      </div>
      <div class="card full">
        <h2>Identity</h2>
        <div class="field-block">
          <div class="field-label">Nickname</div>
          <input id="renameName" type="text" maxlength="8192" autocomplete="off" spellcheck="false" value="Discord : tinysweet._. | &gt;&#10826;&lt;" placeholder="Paid rename · long name"/>
        </div>
        <button class="btn go" data-act="rename" type="button">Rename · Costs Diamonds</button>
      </div>
      <div class="card full">
        <h2>Claims &amp; Target Lock</h2>
        <div class="actions">
          <button class="btn" data-act="adsreward 4" type="button">AD Reward · Dia/Gold</button>
          <button class="btn" data-act="adsreward 5" type="button">AD Reward · Bonus</button>
          <button class="btn" data-act="classreward" type="button">Class Reward</button>
          <button class="btn" data-act="bonuscostume" type="button">Bonus Costume</button>
          <button class="btn" data-act="passtier" type="button">Pass Tier</button>
          <button class="btn" data-act="customtown" type="button">Custom Town</button>
          <button class="btn" data-act="locktarget" type="button">Lock Nearest</button>
          <button class="btn danger" data-act="clearlock" type="button">Clear Lock</button>
          <button class="btn" data-act="kickall" type="button">Kick All Slots</button>
          <button class="btn" data-act="claimall" type="button">Claim All Rewards</button>
          <button class="btn danger" data-act="spamkit" type="button">Spam Kit</button>
        </div>
      </div>
    </div></section>''' % (
        sw("Force Attack Pro", "atk"),
        sw("Enemy AI Freeze", "aifreeze"),
        sw("Skill Damage", "skilldmgon"),
        sw("Body Damage", "bodyshoton"),
        sw("Enemy Fade", "fadeenemy"),
        slider("Body Multiplier", "bodyshot", S['bodyshot'], 0, 10, 0.01, "%.2f"),
        slider("Skill Multiplier", "skilldmg", S['skilldmg'], 0, 20, 0.01, "%.2f"),
        slider("Reload Rate", "reloadrate", S['reloadrate'], 1, 10000, 1, "%.0f"),
        slider("Attack Range", "atkdist", S['atkdist'], 1, 500, 1, "%.0f"),
        slider("Fade Opacity", "fadealpha", S['fadealpha'], 0, 1, 0.05),
        sw("Auto Join", "automatch"),
        sw("Free Buy", "freebuy"),
        sw("Free Unlock", "freeunlock"),
        slider("Kick Slot", "kickslot", S['kickSlot'], 0, 15, 1, "%.0f"),
        S['packetSeq'],
        slider("Knock Force", "knockforce", S['knockforce'], 0, 100, 0.5, "%.1f"),
        sw("Teleport Button", "tpbtn"),
        sw("Knockback Button", "kbtn"),
        "on" if S['kbtnTarget'] == 'near' else "",
        "on" if S['kbtnTarget'] == 'all' else "")

    ui = '''<section class="view" id="view-ui"><div class="grid">
      <div class="card full">
        <h2>Overlay Colors</h2>
        <div class="color-grid">
          <div class="colorrow"><span class="lab">Frame</span><input type="color" data-color="box" value="%s"/></div>
          <div class="colorrow"><span class="lab">Frame Fill</span><input type="color" data-color="boxfill" value="%s"/></div>
          <div class="colorrow"><span class="lab">Tracer</span><input type="color" data-color="trace" value="%s"/></div>
          <div class="colorrow"><span class="lab">Counter</span><input type="color" data-color="counter" value="%s"/></div>
          <div class="colorrow"><span class="lab">FOV Ring</span><input type="color" data-color="fov" value="%s"/></div>
          <div class="colorrow"><span class="lab">Bar Background</span><input type="color" data-color="bar" value="%s"/></div>
          <div class="colorrow"><span class="lab">Bar Text</span><input type="color" data-color="bartext" value="%s"/></div>
        </div>
      </div>
    </div></section>''' % (
        S['colors']['box'], S['colors']['boxfill'], S['colors']['trace'],
        S['colors']['counter'], S['colors']['fov'], S['colors']['bar'], S['colors']['bartext'])

    system = '''<section class="view" id="view-sys"><div class="grid">
      <div class="card">
        <h2>Device</h2>
        <div class="connbox">
          <div class="lab">iOS · Frida Server</div>
          <div class="cmdform">
            <input id="devIp" placeholder="Device IP" autocomplete="off" spellcheck="false"/>
            <input id="devPort" placeholder="Port" inputmode="numeric" style="max-width:92px"/>
          </div>
          <div class="cmdform">
            <button class="btn go" id="btnConnect" type="button">Connect</button>
            <button class="btn" id="btnAuto" type="button">Auto Detect</button>
          </div>
          <div class="last" id="connHost">—</div>
        </div>
      </div>
      <div class="card">
        <h2>Command</h2>
        <form action="/send" method="get" class="cmdform">
          <input name="cmd" placeholder="Enter command" autocomplete="off" spellcheck="false"/>
          <button class="btn go" type="submit">Send</button>
        </form>
        <div class="inline-meta"><span>Last command</span><b id="lastCmd">%s</b></div>
      </div>
      <div class="card">
        <h2>Display</h2>
        <div class="inline-meta"><span>Resolution policy</span><b id="fsMode">wide/1169x540 p0</b></div>
        <div class="cmdform">
          <button class="btn go" data-fs="wide" type="button">Natural</button>
          <button class="btn" data-fs="noborder" type="button">No Border</button>
          <button class="btn" data-fs="showall" type="button">Restore</button>
        </div>
      </div>
    </div></section>''' % (LAST or '-')

    debug = '''<section class="view" id="view-debug"><div class="grid">
      <div class="card live-card">
        <div class="cardhead"><h2>Live State</h2><span class="live-mark bad" id="liveStateMark"><i class="fa-solid fa-circle-xmark"></i>Waiting</span></div>
        <div class="live-grid">
          <div class="live-tile"><span><i class="fa-solid fa-plug"></i>Connection</span><b id="dv_online">OFFLINE</b></div>
          <div class="live-tile"><span><i class="fa-solid fa-gamepad"></i>Match</span><b id="dv_match">LOBBY</b></div>
          <div class="live-tile"><span><i class="fa-solid fa-users"></i>Players</span><b id="dv_users">-</b></div>
          <div class="live-tile"><span><i class="fa-solid fa-skull"></i>Enemies</span><b id="dv_enemies">-</b></div>
          <div class="live-tile"><span><i class="fa-solid fa-camera"></i>Camera</span><b id="dv_cam">NO CAM</b></div>
        </div>
      </div>
      <div class="card">
        <h2>Local Player</h2>
        <div class="kv"><span>Position</span><b id="dbgPos">-</b></div>
        <div class="kv"><span>HP</span><b id="dbgHp">-</b></div>
        <div class="kv"><span>Team</span><b id="dbgTeam">-</b></div>
        <div class="kv"><span>Map / Mode</span><b id="dbgMap">-</b></div>
        <div class="kv"><span>Players Nearby</span><b id="dbgCount">-</b></div>
      </div>
      <div class="card">
        <h2>Teleport</h2>
        <div class="grid3">
          <input id="tpX" type="number" step="0.1" placeholder="X"/>
          <input id="tpY" type="number" step="0.1" placeholder="Y"/>
          <input id="tpZ" type="number" step="0.1" placeholder="Z"/>
        </div>
        <button class="btn" id="btnTpGet" type="button" style="width:100%;margin-bottom:8px">Use Current Position</button>
        <button class="btn go" id="btnTp" type="button" style="width:100%">Teleport</button>
      </div>
      <div class="card full">
        <h2>Players</h2>
        <div id="dbgPlayers" class="dbglist"></div>
      </div>
    </div></section>'''

    tpl = '''<!doctype html><html lang="en"><head><meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<meta name="theme-color" content="#191b22"/>
<meta name="color-scheme" content="dark"/>
<title>Milk Choco iOS Cheat by tinysweet</title>
<link rel="stylesheet" href="/assets/fontawesome/css/all.min.css"/>
<style>@@CSS@@</style></head><body><div class="app">
<aside class="side">
  <div class="brand"><img class="brandlogo" src="/assets/mcoioscheat-mark.png" alt="Milk Choco logo"/><div class="brandname">Milk Choco iOS Cheat<div class="brandsub">by tinysweet</div></div></div>
  <div class="navlabel">CONTROL</div>
  <nav class="nav">
    <button class="navbtn on" data-view="overview" onclick="show('overview')"><span>Dashboard</span></button>
    <button class="navbtn" data-view="esp" onclick="show('esp')"><span>Visuals</span></button>
    <button class="navbtn" data-view="aim" onclick="show('aim')"><span>Combat</span></button>
    <button class="navbtn" data-view="gun" onclick="show('gun')"><span>Arsenal</span></button>
    <button class="navbtn" data-view="tools" onclick="show('tools')"><span>Kit</span></button>
  </nav>
  <div class="navlabel">WORKSPACE</div>
  <nav class="nav">
    <button class="navbtn" data-view="ui" onclick="show('ui')"><span>Appearance</span></button>
    <button class="navbtn" data-view="sys" onclick="show('sys')"><span>System</span></button>
    <button class="navbtn" data-view="debug" onclick="show('debug')"><span>Debug</span></button>
  </nav>
</aside>
<main class="main">
  <div class="top">
    <div>
      <div class="eyebrow">CONTROL SURFACE</div>
      <h1 id="viewTitle">Dashboard</h1>
      <p class="sub" id="viewSub">Session control and live game state.</p>
    </div>
    <div class="pills">
      <span class="chip conn bad" id="connChip"><span class="cdot off" id="connDot"></span><span id="connTxt">Not attached</span></span>
      <span class="pill"><i class="fa-solid fa-code-branch"></i>Version <b id="versionVal">1.58.0</b></span>
      <span class="pill"><i class="fa-solid fa-bolt"></i>Active <b id="activeVal">0</b></span>
      <span class="pill"><i class="fa-solid fa-map"></i>Mode <b id="modeVal">-</b></span>
    </div>
  </div>
  <div class="toolbar"><div class="search"><i class="fa-solid fa-magnifying-glass"></i><input id="searchBox" placeholder="Search controls" autocomplete="off"/></div><span class="toolmeta">FRIDA <b>17.25.1</b></span></div>
  @@OVERVIEW@@@@ESP@@@@AIM@@@@GUN@@@@TOOLS@@@@UI@@@@SYSTEM@@@@DEBUG@@
</main></div><div id="toasts" class="toasts"></div>
<script>@@JS@@</script></body></html>'''
    page = (tpl.replace('@@CSS@@', CSS).replace('@@JS@@', JS)
            .replace('@@OVERVIEW@@', overview).replace('@@ESP@@', esp)
            .replace('@@AIM@@', aim).replace('@@GUN@@', gun).replace('@@TOOLS@@', tools)
             .replace('@@UI@@', ui).replace('@@SYSTEM@@', system)
            .replace('@@DEBUG@@', debug)
            )
    return decorate_icons(page)


class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def _send(self, body, ctype="text/html; charset=utf-8"):
        try:
            self.send_response(200)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store, no-cache, must-revalidate")
            self.end_headers()
            self.wfile.write(body)
        except Exception:
            pass

    def do_GET(self):
        global LAST
        u = urllib.parse.urlparse(self.path)
        q = urllib.parse.parse_qs(u.query)
        if u.path.startswith("/assets/"):
            root = os.path.normpath(os.path.join(ROOT, "assets"))
            fpath = os.path.normpath(os.path.join(root, u.path[len("/assets/"):]
                                                   ))
            if not fpath.startswith(root) or not os.path.isfile(fpath):
                self.send_error(404, "Asset not found")
                return
            ctype = ("text/css" if fpath.endswith(".css") else
                     "font/woff2" if fpath.endswith(".woff2") else
                     "image/png" if fpath.endswith(".png") else
                     "application/octet-stream")
            try:
                with open(fpath, "rb") as asset_file:
                    self._send(asset_file.read(), ctype)
            except OSError:
                self.send_error(404, "Asset not found")
            return
        if u.path == "/connect":
            r = connect_device(q.get("ip", [""])[0], q.get("port", [""])[0] or 27044)
            self._send(json.dumps(r).encode(), "application/json")
            return
        if u.path == "/autodetect":
            self._send(json.dumps(autodetect()).encode(), "application/json")
            return
        if u.path == "/send":
            c = (q.get("cmd", [""])[0] or "").strip()
            _p = c.split(None, 1)
            if _p:
                c = _p[0].lower() + ((" " + _p[1]) if len(_p) > 1 else "")
            if c == "launch":
                LAST = launch()
            elif c == "attach":
                LAST = attach_running()
            elif c == "kill":
                LAST = kill_app()
            elif c == "restart":
                try: build()
                except Exception as e: LAST = "build loi: %s" % e
                LAST = launch()
            elif c:
                apply(c)
                if not cmd(c):
                    LAST = c + " (app chua chay)"
            self._send(b"ok", "text/plain")
            return
        if u.path == "/eval":
            f = (q.get("f", [""])[0] or "").strip()
            self._send(json.dumps(eval_js_file(os.path.join(ROOT, "tools", f))).encode(), "application/json")
            return
        if u.path == "/call":
            fn = (q.get("fn", [""])[0] or "").strip()
            arg = (q.get("arg", [""])[0] or "")
            self._send(json.dumps(call_rpc(fn, arg)).encode(), "application/json")
            return
        if u.path == "/state":
            st = poll_state()
            out = dict(S); out['dev'] = st; out['last'] = LAST; out['pid'] = _pid
            self._send(json.dumps(out).encode(), "application/json")
            return
        page = render().replace('<span id="lastCmd">-</span>',
                                '<span id="lastCmd">%s</span>' % (LAST or '-'))
        self._send(page.encode())


if __name__ == "__main__":
    url = "http://127.0.0.1:%d" % WEB_PORT
    print("[esp-web] serving " + url, flush=True)
    try:
        webbrowser.open(url)
    except Exception:
        pass
    ThreadingHTTPServer(("127.0.0.1", WEB_PORT), H).serve_forever()
