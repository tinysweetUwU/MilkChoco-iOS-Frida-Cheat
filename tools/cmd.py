import sys, urllib.request, urllib.parse
base = 'http://127.0.0.1:8777'
cmd = " ".join(sys.argv[1:]).strip()
if cmd.startswith("eval "):
    f = sys.argv[2]
    url = base + '/eval?' + urllib.parse.urlencode({'f': f})
    try:
        print(urllib.request.urlopen(url, timeout=60).read().decode())
    except Exception as e:
        print('ERR', e)
elif cmd.startswith("call "):
    parts = sys.argv[2:]
    url = base + '/call?' + urllib.parse.urlencode({'fn': parts[0], 'arg': parts[1] if len(parts) > 1 else ''})
    try:
        print(urllib.request.urlopen(url, timeout=60).read().decode())
    except Exception as e:
        print('ERR', e)
elif cmd:
    url = base + '/send?' + urllib.parse.urlencode({'cmd': cmd})
    try:
        print(urllib.request.urlopen(url, timeout=60).read().decode())
    except Exception as e:
        print('ERR', e)
else:
    print(urllib.request.urlopen(base + '/state', timeout=30).read().decode())
