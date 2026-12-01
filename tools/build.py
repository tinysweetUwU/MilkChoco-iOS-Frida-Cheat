import os
import subprocess
import sys
import platform

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
AGENT = os.path.join(ROOT, "agent")
SRC = os.path.join(AGENT, "src", "agent.js")
OUT = os.path.join(ROOT, "scripts", "_agent.js")

scripts = sys.argv[1:] or ["scripts/offsets.js", "scripts/bypass.js", "scripts/overlay.js", "scripts/cheat.js"]
bypass = "\n".join(open(os.path.join(ROOT, s), encoding="utf-8").read() for s in scripts)

LOG_SHIM = """
(function () {
  console.log = function () {
    try {
      var parts = [];
      for (var i = 0; i < arguments.length; i++) parts.push(String(arguments[i]));
      send({ t: 'debug', text: parts.join(' ') });
    } catch (e) {}
  };
})();
"""
src = "import ObjC from 'frida-objc-bridge';\n" + LOG_SHIM + "\n" + bypass
open(SRC, "w", encoding="utf-8").write(src)
print("wrote", SRC)

npx = "npx.cmd" if platform.system().lower().startswith("win") else "npx"
try:
    _br = os.path.join(AGENT, "node_modules", "frida-objc-bridge", "index.js")
    with open(_br, "r", encoding="utf-8") as f:
        _src = f.read()
    _old_name = ("                if (cachedName === null)\n"
                 "                    cachedName = (function () { var p = api.protocol_getName(handle);"
                 " return p.isNull() ? '' : p.readCString(); })();")
    _new_name = ("                if (cachedName === null) {\n"
                 "                    cachedName = '';\n"
                 "                    if (!handle.isNull()) {\n"
                 "                        try {\n"
                 "                            const pn = api.protocol_getName(handle);\n"
                 "                            if (!pn.isNull()) cachedName = pn.readCString();\n"
                 "                        } catch (err) { dbgProtoName(handle, err); }\n"
                 "                    }\n"
                 "                }")
    _n1 = _src.count(_old_name)
    _src = _src.replace(_old_name, _new_name)

    _old_keys = ("                            const name = (function () { var p = api.protocol_getName(handle);"
                 " return p.isNull() ? '' : p.readCString(); })();")
    _new_keys = ("                            let name = '';\n"
                 "                            if (!handle.isNull()) {\n"
                 "                                try {\n"
                 "                                    const pn = api.protocol_getName(handle);\n"
                 "                                    if (!pn.isNull()) name = pn.readCString();\n"
                 "                                } catch (err) { dbgProtoName(handle, err); }\n"
                 "                            }")
    _n2 = _src.count(_old_keys)
    _src = _src.replace(_old_keys, _new_keys)

    _helper = ("var __protoErrLogged = false;\n"
               "function dbgProtoName(handle, err) {\n"
               "    if (__protoErrLogged) return;\n"
               "    __protoErrLogged = true;\n"
               "    let st = '';\n"
               "    try { st = (new Error('proto')).stack || ''; } catch (e) {}\n"
               "    console.log('[objc-proto] bad protocol handle ' + handle + ' err=' + err + '\\n' + st);\n"
               "}\n")
    if "function dbgProtoName" not in _src:
        _src = _src.replace("import", _helper + "import", 1)

    with open(_br, "w", encoding="utf-8") as f:
        f.write(_src)
    print("[build] patched objc-bridge protocol name (getter=%d, ownKeys=%d)" % (_n1, _n2))

    _api = os.path.join(AGENT, "node_modules", "frida-objc-bridge", "lib", "api.js")
    with open(_api, "r", encoding="utf-8") as f:
        _asrc = f.read()
    if "exceptions: 'steal'" in _asrc:
        _asrc = _asrc.replace("exceptions: 'steal'", "exceptions: 'propagate'")
        with open(_api, "w", encoding="utf-8") as f:
            f.write(_asrc)
        print("[build] objc-bridge exceptions -> propagate")
except Exception as e:
    print("[build] bridge patch warn:", e)

r = subprocess.run([npx, "frida-compile", SRC, "-o", OUT], cwd=AGENT)
if r.returncode:
    sys.exit(r.returncode)

with open(OUT, "r", encoding="utf-8") as f:
    _lines = f.readlines()
if _lines and _lines[0].strip() == "\U0001f4e6":
    _start = next((i + 1 for i, _l in enumerate(_lines[:8]) if _l.strip() == "\u2704"), 0)
    _code = _lines[_start:]
    _end = next((i for i, _l in enumerate(_code) if _l.strip() == "\u2704"), len(_code))
    with open(OUT, "w", encoding="utf-8") as f:
        f.write("".join(_code[:_end]))
    print("[build] stripped esbuild preamble/source map")
sys.exit(0)
