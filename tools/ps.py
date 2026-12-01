import frida, os
HOST = os.environ.get("FRIDA_HOST", "192.168.100.4:27044")
d = frida.get_device_manager().add_remote_device(HOST)
print("device", d)
try:
    ps = d.enumerate_processes()
    print("nprocs", len(ps))
    for p in ps:
        if 'milk' in (p.name or '').lower():
            print("MATCH", p.pid, repr(p.name))
except Exception as e:
    print("enum err", e)
