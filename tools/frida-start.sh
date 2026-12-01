#!/bin/zsh
PORT=27044; PW="${TS_PASS:?Set TS_PASS truoc khi chay}"; bash -c "echo > /dev/tcp/127.0.0.1/$PORT" 2>/dev/null && echo "frida-server da chay o 127.0.0.1:$PORT -> bo qua, khong start lai" || (echo "$PW" | sudo -S killall -9 frida-server 2>/dev/null; sleep 1; echo "$PW" | sudo -S /bin/sh -c "nohup /usr/sbin/frida-server -l 0.0.0.0:$PORT >/tmp/frida.log 2>&1 &"; sleep 2; cat /tmp/frida.log)
echo "frida-server: 0.0.0.0:27044"
