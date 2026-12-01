const OFF = OFFSETS.xigncode.checks;
const REPORT = OFFSETS.xigncode.reporter;
const JB_PATHS = OFFSETS.jbPaths;

function log() {
  const a = Array.prototype.slice.call(arguments);
  console.log('[ts-bypass] ' + a.join(' '));
}

function globExp(name) {
  try {
    const p = Module.getGlobalExportByName(name);
    if (p) return p;
  } catch (e) { }
  try {
    const p = Module.getGlobalExportByName('_' + name);
    if (p) return p;
  } catch (e) { }
  return null;
}

function findModule() {
  const mods = Process.enumerateModules();
  for (let i = 0; i < mods.length; i++) {
    if (mods[i].name.toLowerCase() === 'xigncode') return mods[i];
  }
  return null;
}

function isJBPath(p) {
  if (p === null || p === undefined) return false;
  let s = null;
  try { s = Memory.readUtf8String(p, 4096); } catch (e) { return false; }
  if (!s) return false;
  for (let i = 0; i < JB_PATHS.length; i++) {
    if (s.indexOf(JB_PATHS[i]) === 0) return true;
  }
  return false;
}

function hookChecks(m) {
  let n = 0;
  for (const name of Object.keys(OFF)) {
    const addr = m.base.add(OFF[name]);
    try {
      const cb = new NativeCallback(function () { return 0; }, 'int',
        ['pointer', 'pointer', 'pointer', 'pointer', 'pointer']);
      Interceptor.replace(addr, cb);
      n++;
    } catch (e) {
      log('check hook FAIL', name, e);
    }
  }
  log('layer1: hooked ' + n + ' check routines');
}

function hookReporter(m) {
  const specs = [
    ['Reporter_Write4', REPORT.Reporter_Write4, ['pointer', 'int', 'int', 'pointer', 'pointer']],
    ['Reporter_Write5', REPORT.Reporter_Write5, ['pointer', 'int', 'int', 'pointer', 'pointer', 'pointer']],
    ['Reporter_Write3', REPORT.Reporter_Write3, ['pointer', 'int', 'pointer', 'pointer']],
    ['Reporter_Write4b', REPORT.Reporter_Write4b, ['pointer', 'int', 'pointer', 'pointer', 'pointer']],
  ];
  for (const [name, off, types] of specs) {
    try {
      const cb = new NativeCallback(function (a, b, c, d, e, f) {
        log('report-sink: ' + name + ' level=' + b + ' ecode=0x' + (c >>> 0).toString(16));
        return 0;
      }, 'int', types);
      Interceptor.replace(m.base.add(off), cb);
      log('layer2: hooked', name);
    } catch (e) {
      log('layer2 hook FAIL', name, e);
    }
  }
  try {
    Interceptor.replace(m.base.add(REPORT.OnHackDetected),
      new NativeCallback(function () { return 0; }, 'int', ['pointer', 'int', 'pointer']));
    log('layer2: hooked OnHackDetected');
  } catch (e) {
    log('layer2 hook FAIL OnHackDetected', e);
  }
}

function hookTerminate(m) {
  try {
    Interceptor.replace(m.base.add(OFFSETS.xigncode.terminate), new NativeCallback(function () {
      log('layer5: TERMINATE blocked');
      return 0;
    }, 'int', ['pointer']));
    log('layer5: terminate (sub_B9864) blocked');
  } catch (e) {
    log('layer5 hook FAIL terminate', e);
  }
}

function bt(ctx) {
  try {
    return Thread.backtrace(ctx).map(function (a) {
      const s = DebugSymbol.fromAddress(a);
      return (s.moduleName || '?') + ':' + (s.name || a.toString());
    }).join(' <- ');
  } catch (e) { return '?'; }
}

function hookExitWatch() {
  
  ['exit', '_exit', 'abort', '_Exit'].forEach(function (n) {
    const p = globExp(n);
    if (!p) return;
    Interceptor.attach(p, { onEnter: function () {
      log('EXIT-WATCH ' + n + ' FROM ' + bt(this.context));
    } });
  });
  log('exit-watch installed');
}

function installExceptionHandler() {
  try {
    Process.setExceptionHandler(function (d) {
      const ctx = d.context || d.nativeContext || null;
      log('EXCEPTION type=' + (d.type || '?') + ' address=' + (d.address || '0') +
        ' mem=' + (d.memoryOperation || '?') + '@' + (d.memoryAddress || '0') +
        ' FROM ' + bt(ctx));
      return false;
    });
    log('exception handler installed');
  } catch (e) {
    log('exception handler FAIL ' + e);
  }
}

function hookObjcThrow() {
  const p = globExp('objc_exception_throw');
  if (!p) return;
  try {
    Interceptor.attach(p, {
      onEnter: function () {
        const trace = bt(this.context);
        
        
        if (trace.indexOf('+[UIScreen initialize]') >= 0 &&
            trace.indexOf('SecTaskCopyValueForEntitlement') >= 0) return;
        let msg = '?';
        try { msg = Memory.readUtf8String(this.args[0], 400) || '?'; } catch (e) {}
        log('OBJC THROW ' + msg + ' FROM ' + trace);
      }
    });
    log('objc throw watch installed');
  } catch (e) {
    log('objc throw watch FAIL ' + e);
  }
}

function hookKillPaths() {
  const specs = [
    ['kill', 'int', ['int', 'int']],
    ['pthread_kill', 'int', ['pointer', 'int']],
    ['raise', 'int', ['int']],
  ];
  let n = 0;
  for (const [name, ret, types] of specs) {
    const p = globExp(name);
    if (!p) continue;
    try {
      Interceptor.replace(p, new NativeCallback(function () {
        log('signal blocked: ' + name + ' pid=' + arguments[0] + ' sig=' + arguments[1] +
          ' FROM ' + bt(this.context));
        return 0;
      }, ret, types));
      n++;
    } catch (e) {
      log('signal hook FAIL ' + name + ' ' + e);
    }
  }
  
  const sp = globExp('syscall');
  if (sp) {
    try {
      const sysArgs = ['int', 'int', 'int', 'int', 'int', 'int', 'int'];
      const orig = new NativeFunction(sp, 'int', sysArgs);
      Interceptor.replace(sp, new NativeCallback(function (num, a1, a2, a3, a4, a5, a6) {
        
        if (num === 1) {
          log('signal blocked: SYS_exit code=' + a1 + ' FROM ' + bt(this.context));
          return 0;
        }
        if (num === 20 && a2 === 9) {
          log('signal blocked: SYS_kill FROM ' + bt(this.context));
          return 0;
        }
        return orig(num, a1, a2, a3, a4, a5, a6);
      }, 'int', sysArgs));
      n++;
    } catch (e) {
      log('signal hook FAIL syscall ' + e);
    }
  }
  log('layer5: signal paths blocked ' + n);
}

function hookPtrace() {
  const p = globExp('ptrace');
  if (!p) { log('ptrace not found'); return; }
  Interceptor.replace(p, new NativeCallback(function () { return 0; }, 'int',
    ['int', 'int', 'pointer', 'int']));
  log('layer3: ptrace -> 0');
}

function hookGetppid() {
  const p = globExp('getppid');
  if (!p) return;
  Interceptor.replace(p, new NativeCallback(function () { return 1; }, 'int', []));
  log('layer3: getppid -> 1');
}

function hookSysctl() {
  const p = globExp('sysctl');
  if (!p) { log('sysctl not found'); return; }
  Interceptor.attach(p, {
    onEnter: function (args) {
      this.name = args[0];
      this.oldp = args[2];
    },
    onLeave: function (ret) {
      try {
        if (ret.toInt32() !== 0) return;
        if (this.name.isNull() || this.oldp.isNull()) return;
        const n0 = this.name.readS32();
        const n1 = this.name.add(4).readS32();
        const n2 = this.name.add(8).readS32();
        
        if (n0 === 1 && n1 === 14 && n2 === 1) {
          const fp = this.oldp.add(OFFSETS.xigncode.sysctlPFlag); 
          const f = fp.readS32();
          if (f & 0x800) { 
            fp.writeS32(f & ~0x800);
          }
        }
      } catch (e) { }
    }
  });
  log('layer3: sysctl P_TRACED masked');
}

function hookFileAccess() {
  const defs = [
    ['stat', 'stat', 'int', ['pointer', 'pointer']],
    ['lstat', 'lstat', 'int', ['pointer', 'pointer']],
    ['access', 'access', 'int', ['pointer', 'int']],
    ['fopen', 'fopen', 'pointer', ['pointer', 'pointer']],
    ['opendir', 'opendir', 'pointer', ['pointer']],
  ];
  for (const [label, sym, ret, types] of defs) {
    const addr = globExp(sym);
    if (!addr) continue;
    try {
      const orig = new NativeFunction(addr, ret, types);
      const cb = new NativeCallback(function (p) {
        if (isJBPath(p)) {
          return ret === 'int' ? -1 : NULL;
        }
        return orig.apply(null, arguments);
      }, ret, types);
      Interceptor.replace(addr, cb);
      log('layer4: hooked', label);
    } catch (e) {
      log('layer4 hook FAIL', label, e);
    }
  }
}

function main() {
  const m = findModule();
  if (!m) {
    log('xigncode not loaded yet; retrying');
    const t = setInterval(function () {
      const x = findModule();
      if (x) { clearInterval(t); start(x); }
    }, 50);
    return;
  }
  start(m);
}

function start(m) {
  log('xigncode base=' + m.base + ' size=' + m.size + ' path=' + m.path);
  hookChecks(m);
  hookReporter(m);
  hookTerminate(m);
  hookPtrace();
  hookGetppid();
  hookSysctl();
  hookFileAccess();
  hookExitWatch();
  hookKillPaths();
  hookObjcThrow();
  installExceptionHandler();
  log('bypass active');
  let beat = 0;
  setInterval(function () {
    beat++;
    log('alive beat ' + beat + ' pid=' + Process.id);
  }, 5000);
}

main();
