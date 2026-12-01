'use strict';
/*
 * Real player provider: reads UserInfor world positions, projects through the
 * active cocos2d Camera view-projection matrix, fills ESP.players in UI points.
 *
 * Layout discovered at runtime:
 *   UserInfor+0x1A0 (+416) = y   (+412 = x, +420 = z)
 *   Camera object : vptr == cam_vtable_addrpoint
 *   Camera+0x388   = 4x4 view-projection (column-major, OpenGL)
 *   Director design resolution = 960x540 ; GL view = full screen
 */

const PROVIDER = {
  base: null, camAp: null, cam: null, self: ptr(0),
  users: {}, userKeys: [], nameCache: {}, SW: 812, SH: 375, DW: 960, DH: 540,
  vp: { x: 0, y: 0, w: 812, h: 375 }, _M: new Array(16), _AM: new Array(16), _ps: 1, _ox: 0, _oy: 0,
  _sx: 1, _sy: 1,
  fs: { mode: 'wide', policy: 0, applied: 0, last: '-', designW: 960, fn: null,
        sw: 812, sh: 375, bootHook: 0, layoutHook: 0, bootHits: 0, bootLast: '-' },
  _posF: {},
  _fx0: 0, _fy0: 0, _camFn: null, _lockPtr: ptr(0), _lockKey: null, _lockT: 0,
  packetTarget: { mode: 'self', seq: 0 },
  renameCtx: ptr(0), renameMode: 0, renameFreeFlag: 0, renameLast: { ok: false, bytes: 0, at: 0 },
  pktTrace: false, pktLog: [], pktHits: 0, pktRaw: '', _packetCd: {}, unlockClass: 1, unlockAt: 0, unlockDone: 0, unlockTotal: 0,
  ready: false, lastCamScan: 0, lastSelf: ptr(0), lastSeen: 0, charH: 8.0,
  _endedAt: 0, _leavePrev: false, _matchSince: 0,
  _respawnReq: null, _respawnSeq: 0, _respawnAliveSince: 0,
  seen: {}, teamLog: [],
  aim: { on: false, fov: 25, speed: 0.35, part: 'head', target: 'nearest', when: 'always', dist: 50, hp: 30 },
  _aimT: 0, _lastTarget: null, fovCircle: null, _dbg: { vel: 0, ulProg: -1, ulDone: false, dmg: { n: 0, orig: 0, out: 0, on: false },
          dmgH: { n: 0, orig: 0, out: 0 }, dmgB: { n: 0, orig: 0, out: 0 },
          aim: { n: 0, ring: 0, team: 0, dead: 0, dist: 0, hp: 0, wrote: 0, sx: 0, sy: 0,
                 muzzle: 9, curX: 0, curY: 0, wantX: 0, wantY: 0, dy: 0, horiz: 0, outX: 0, outY: 0, clamped: 0 },
          psW: 0, psR: 0, psBase: 0, milkFire: 0, milkMap: -1,
          botFire: 0, kit: '-', cam: '', vp: '', zoom: 1,
          leaveFlag: false, packetSkip: 0, respawnSkip: 0, matchHooks: 0 },
  speed: { on: false, mult: 1.0 },
  _sizeBase: {}, _holeOrig: {}, _holeRatio: {},
  _sizeTouched: false, _spriteTeams: {}, _freeze: {}, _bottle: { last: -1, fired: false, at: 0 },
  guns: { norecoil: false, nospread: false, fastreload: false, reloadrate: 1000.0,
          headshot: 0, bodyshoton: false, bodyshot: 1.0, dmgon: false,
          skilldmgon: false, skilldmg: 1.0, size: 1.0,
          atk: false, atkdist: 60.0, friendlyFire: false,
          aifreeze: false, fadeenemy: false, fadealpha: 0.25,
          respawn: false, hole: false, holed: 3.0, psizeon: false,
          milkflash: false, bottleauto: false, automatch: false, freebuy: false, freeunlock: false,
          infiniteJump: false,
          kickSlot: 0, knockforce: 8.0 },
  DOC: '/var/mobile/Containers/Data/Application/3414B779-1391-46C9-A177-AE8F93410D2D/Documents',
};

function pRdF(p, o) { try { return p.add(o).readFloat(); } catch (e) { return 0; } }

// IDA: qword_105480730 is the live local character. Re-read it; PROVIDER.self

function localChar() {
  try {
    const p = PROVIDER.base.add(OFFSETS.global.selfPtr).readPointer();
    return p.isNull() ? PROVIDER.self : p;
  } catch (e) { return PROVIDER.self; }
}

/* IDA sub_100A6FD70: caller loads qword_105486180 into X0, then walks
 * a1[1] as list head and a1+2 as sentinel. The global itself is a pointer to
 * that list object; reading g+8 like the old guard did sampled unrelated data.
 * Stale links can point into Mach-O text (InitFunc_230) or into freed/packed
 * memory, then fault on LDR X9,[X22,#8] at 0x100A6FDBC. */
let _actionMod = null;
function actionModule() {
  if (_actionMod) return _actionMod;
  try {
    _actionMod = Process.enumerateModules().find(function (m) { return m.name === 'MilkChoco'; }) || null;
  } catch (e) { _actionMod = null; }
  return _actionMod;
}
function badActionPtr(p, sentinel) {
  if (!p || p.isNull()) return 'null';
  if (p.equals(sentinel)) return null;
  const m = actionModule();
  if (!m) return null;
  try {
    const rel = p.sub(m.base).toInt32();
    if (rel >= 0 && rel < m.size) return 'text';
  } catch (e) {}
  return null;
}
function safePtrRead(p) {
  try { return p.readPointer(); } catch (e) { return null; }
}
function readableNode(p) {
  try { p.readByteArray(0x30); return true; } catch (e) { return false; }
}
function checkActionNode(p, sentinel, at) {
  if (!p || p.isNull()) return { node: p || ptr(0), why: 'null', at: at };
  if (p.equals(sentinel)) return null;
  const bad = badActionPtr(p, sentinel);
  if (bad) return { node: p, why: bad, at: at };
  if (!readableNode(p)) return { node: p, why: 'unreadable-node', at: at };
  const cb = safePtrRead(p.add(0x28));
  if (!cb) return { node: p, why: 'unreadable-callback', at: at };
  return null;
}
function scanActionChain(a1) {
  const sentinel = a1.add(16);
  let cur = safePtrRead(a1.add(8));
  const seen = {};
  for (let i = 0; i < 512; i++) {
    let bad = checkActionNode(cur, sentinel, i);
    if (bad) return bad;
    if (cur.equals(sentinel)) return null;
    const key = cur.toString();
    if (seen[key]) return { node: cur, why: 'outer-loop', at: i };
    seen[key] = 1;

    const child = safePtrRead(cur.add(8));
    if (!child) return { node: cur, why: 'unreadable-child', at: i };
    let next;
    if (!child.isNull()) {
      let n = child;
      for (let j = 0; j < 512; j++) {
        bad = checkActionNode(n, sentinel, i + '.' + j);
        if (bad) return bad;
        const link = safePtrRead(n);
        if (!link) return { node: n, why: 'unreadable-child-next', at: i + '.' + j };
        if (link.isNull()) { next = n; break; }
        n = link;
      }
      if (!next) return { node: cur, why: 'child-loop', at: i };
    } else {
      let n = cur;
      for (let j = 0; j < 512; j++) {
        const parent = safePtrRead(n.add(16));
        if (!parent || parent.isNull()) return { node: n, why: 'null-parent', at: i + '.' + j };
        if (parent.equals(sentinel)) { next = parent; break; }
        bad = checkActionNode(parent, sentinel, i + '.' + j);
        if (bad) return bad;
        const back = safePtrRead(parent);
        if (!back) return { node: parent, why: 'unreadable-parent-back', at: i + '.' + j };
        if (back.equals(n)) { next = parent; break; }
        n = parent;
      }
      if (!next) return { node: cur, why: 'parent-loop', at: i };
    }
    if (next.equals(sentinel)) return null;
    cur = next;
  }
  return { node: cur, why: 'outer-loop', at: 512 };
}
function actionListObject() {
  if (!PROVIDER.base) return null;
  try {
    const a1 = PROVIDER.base.add(OFFSETS.global.actionList).readPointer();
    if (a1.isNull() || !readableNode(a1)) return null;
    return a1;
  } catch (e) { return null; }
}
function clearActionList(a1) {
  if (!a1) return false;
  try {
    a1.add(8).writePointer(a1.add(16)); 
    return true;
  } catch (e) { return false; }
}
function guardActionListObject(a1) {
  if (!a1) return false;
  const bad = scanActionChain(a1);
  if (!bad) return false;
  const ok = clearActionList(a1);
  PROVIDER._dbg.actionRepair = (PROVIDER._dbg.actionRepair || 0) + 1;
  PROVIDER._dbg.actionLast = bad.why + ' ' + bad.node + ' @' + bad.at;
  console.log('[cheat] action-list repaired ' + bad.why + ' node=' + bad.node +
              ' at=' + bad.at + ' ok=' + ok);
  return ok;
}
function guardActionList() {
  return guardActionListObject(actionListObject());
}
let _actionGuardTimer = null;
let _actionHook = null;
let _actionFaultHook = null;
let _actionFaultLogT = 0;
function faultyActionNode(node) {
  if (!node || node.isNull()) return true;
  try {
    node.readByteArray(0x30);
    node.add(0x28).readPointer();
    return false;
  } catch (e) {
    return true;
  }
}
function tryInstallActionHook() {
  if (!PROVIDER.base) return false;
  if (!_actionHook) {
    try {
      const at = PROVIDER.base.add(OFFSETS.func.tickActions);
      _actionHook = Interceptor.attach(at, {
        onEnter: function (args) {
          try { guardActionListObject(args[0]); } catch (e) {}
        }
      });
      console.log('[cheat] action tick guard attached');
    } catch (e) {
      console.log('[cheat] action tick guard err ' + e);
    }
  }
  if (!_actionFaultHook) {
    try {
      const at = PROVIDER.base.add(OFFSETS.func.tickFault);
      _actionFaultHook = Interceptor.attach(at, {
        onEnter: function (args) {
          const ctx = this.context;
          let node = null, sentinel = null, head = null;
          try { node = ctx.x22; } catch (e) {}
          try { sentinel = ctx.x21; } catch (e) {}
          try { head = ctx.x20; } catch (e) {}
          if (!faultyActionNode(node) || !sentinel) return;
          let cleared = false;
          try {
            if (head) {
              head.writePointer(sentinel);
              cleared = true;
            }
          } catch (e) {}
          PROVIDER._dbg.actionFault = (PROVIDER._dbg.actionFault || 0) + 1;
          PROVIDER._dbg.actionFaultLast = node + ' cleared=' + cleared;
          try {
            const now = Date.now();
            if (!_actionFaultLogT || now - _actionFaultLogT > 1000) {
              _actionFaultLogT = now;
              console.log('[cheat] action fault guarded node=' + node + ' cleared=' + cleared);
            }
          } catch (e) {}
          try { ctx.pc = PROVIDER.base.add(OFFSETS.func.tickFaultSkip); } catch (e) {}
        }
      });
      console.log('[cheat] action fault guard attached');
    } catch (e) {
      console.log('[cheat] action fault guard err ' + e);
    }
  }
  return !!(_actionHook && _actionFaultHook);
}
function installActionGuard() {
  if (_actionGuardTimer) return;
  _actionGuardTimer = setInterval(function () {
    try { tryInstallActionHook(); patchNullSpriteCrash(); guardActionList(); } catch (e) {}
  }, 50);
}
installActionGuard();

function isSelfChar(p) {
  if (!p || p.isNull()) return false;
  const s = localChar();
  return !!s && !s.isNull() && p.equals(s);
}
function friendlySelfPair(a, b) {
  return !!PROVIDER.guns.friendlyFire && !!a && !!b && !a.isNull() && !b.isNull() &&
         !a.equals(b) && (isSelfChar(a) || isSelfChar(b));
}
function userReadable(u, wantAlive) {
  if (!u || u.isNull()) return false;
  try {
    if (u.readPointer().isNull()) return false;
    const hp = u.add(OFFSETS.user.hp).readS16();
    if (wantAlive === true && hp <= 0) return false;
    if (wantAlive === false && hp > 0) return false;
    const x = u.add(OFFSETS.user.worldX).readFloat();
    const y = u.add(OFFSETS.user.worldY).readFloat();
    const z = u.add(OFFSETS.user.worldZ).readFloat();
    return isFinite(x) && isFinite(y) && isFinite(z) &&
           Math.abs(x) < 1e6 && Math.abs(y) < 1e6 && Math.abs(z) < 1e6;
  } catch (e) { return false; }
}
function liveSelf(wantAlive) {
  const p = localChar();
  return userReadable(p, wantAlive) ? p : null;
}
function trackedUser(u) {
  if (!u || u.isNull()) return false;
  const got = PROVIDER.users[u.toString()];
  return !!got && !got.isNull() && got.equals(u);
}
function hookNative(addr, ret, args, fn) {
  try {
    const p = PROVIDER.base.add(addr);
    const orig = new NativeFunction(p, ret, args);
    Interceptor.replace(p, new NativeCallback(function () {
      return fn(orig, arguments);
    }, ret, args));
  } catch (e) { console.log('[hook] ' + addr.toString(16) + ' err ' + e); }
}
// canAtk has a direct +0xF58/+0xF5A byte compare before it reaches the shared


function withFriendlyTeam(attacker, target, call) {
  if (!isSelfChar(attacker) || !friendlySelfPair(attacker, target)) return call();
  const oldA = attacker.add(3928).readU8(), oldB = attacker.add(3930).readU8();
  const newA = target.add(3928).readU8(), newB = target.add(3930).readU8();
  let patched = false;
  try {
    if (oldA !== newA) { target.add(3928).writeU8(oldA); patched = true; }
    if (oldB !== newB) { target.add(3930).writeU8(oldB); patched = true; }
    return call();
  } finally {
    if (patched) {
      try { target.add(3928).writeU8(newA); } catch (e) {}
      try { target.add(3930).writeU8(newB); } catch (e) {}
    }
  }
}

function filteredPos(key, x, y, z, now) {
  if (!isFinite(x) || !isFinite(y) || !isFinite(z)) return { x: x, y: y, z: z };
  let f = PROVIDER._posF[key];
  if (!f) {
    f = PROVIDER._posF[key] = { x: x, y: y, z: z, t: now };
    return f;
  }
  if (Math.abs(x - f.x) + Math.abs(y - f.y) + Math.abs(z - f.z) > 40) {
    f.x = x; f.y = y; f.z = z; f.t = now;
    return f;
  }
  const dt = Math.max(8, Math.min(120, now - (f.t || now)));
  const a = 1 - Math.exp(-dt / 55);
  f.x += (x - f.x) * a;
  f.y += (y - f.y) * a;
  f.z += (z - f.z) * a;
  f.t = now;
  return f;
}
function pPatternFor(p) {
  let v = p.toString(); if (v.startsWith('0x')) v = v.slice(2);
  v = v.padStart(16, '0'); const b = [];
  for (let i = 0; i < 16; i += 2) b.push(v[14 - i] + v[15 - i]);
  return b.join(' ');
}
function pScanAll(pat, limit) {
  const h = [];
  for (const r of Process.enumerateRanges('rw-')) {
    try { const res = Memory.scanSync(r.base, r.size, pat); for (const x of res) { h.push(x.address); if (h.length >= limit) return h; } } catch (e) {}
  }
  return h;
}

function providerGlobalCam() {
  
  
  for (const off of [OFFSETS.global.cameraObj, OFFSETS.global.cameraObjAlt]) {
    let q = ptr(0);
    try { q = PROVIDER.base.add(off).readPointer(); } catch (e) { continue; }
    if (q.isNull()) continue;
    let vp = ptr(0);
    try { vp = q.readPointer(); } catch (e) { continue; }
    if (!vp.equals(PROVIDER.camAp)) continue;
    const m0 = pRdF(q, OFFSETS.camera.viewProj);
    if (isFinite(m0) && Math.abs(m0) > 0.00001) return q;
  }
  return null;
}
function providerActiveCam() {
  
  // Fall back to the last vtable-verified camera instead of skipping the tick.
  const live = providerGlobalCam();
  if (live) return live;
  const cached = PROVIDER.cam;
  if (!cached || cached.isNull()) return null;
  try { if (cached.readPointer().equals(PROVIDER.camAp)) return cached; } catch (e) {}
  return null;
}

function providerSetViewport(x, y, w, h, dw, dh) {
  PROVIDER.vp = { x: x, y: y, w: w, h: h };
  PROVIDER.SW = w; PROVIDER.SH = h;
  if (dw > 0 && dh > 0) { PROVIDER.DW = dw; PROVIDER.DH = dh; }
  const px = w / PROVIDER.DW, py = h / PROVIDER.DH;
  let sx, sy, ox, oy;
  if (PROVIDER.fs.mode === 'wide' || PROVIDER.fs.mode === 'natural' ||
      PROVIDER.fs.mode === 'exact' || PROVIDER.fs.mode === 'exactfit') {
    sx = px; sy = py; ox = x; oy = y;
  } else if (PROVIDER.fs.mode === 'noborder' || PROVIDER.fs.mode === 'no') {
    sx = sy = Math.max(px, py);
    ox = x + (w - PROVIDER.DW * sx) / 2;
    oy = y + (h - PROVIDER.DH * sy) / 2;
  } else if (PROVIDER.fs.mode === 'fixedwidth') {
    sx = sy = px;
    ox = x; oy = y + (h - PROVIDER.DH * sy) / 2;
  } else if (PROVIDER.fs.mode === 'fixedheight') {
    sx = sy = py;
    ox = x + (w - PROVIDER.DW * sx) / 2; oy = y;
  } else {
    sx = sy = Math.min(px, py);
    ox = x + (w - PROVIDER.DW * sx) / 2;
    oy = y + (h - PROVIDER.DH * sy) / 2;
  }
  PROVIDER._ps = sx; PROVIDER._sx = sx; PROVIDER._sy = sy;
  PROVIDER._ox = ox; PROVIDER._oy = oy;
}

const FS_POLICY = {
  off: 2, showall: 2,
  wide: 0, natural: 0, exact: 0, exactfit: 0,
  noborder: 1, no: 1,
  fixedheight: 3,
  fixedwidth: 4,
};
function fullscreenReadScreen() {
  let w = 812, h = 375;
  try {
    if (typeof ObjC !== 'undefined' && ObjC.available) {
      const b = ObjC.classes.UIScreen.mainScreen().bounds();
      w = Number(b[1][0]) || w;
      h = Number(b[1][1]) || h;
    }
  } catch (e) {}
  if (!(w > 0) || !(h > 0)) { w = 812; h = 375; }
  PROVIDER.SW = w; PROVIDER.SH = h;
  
  
  PROVIDER.fs.sw = Math.max(w, h);
  PROVIDER.fs.sh = Math.min(w, h);
}
function fullscreenPlan(mode) {
  let m = String(mode || 'wide').toLowerCase().trim();
  if (m === 'on' || m === 'full' || m === 'fullscreen') m = 'wide';
  if (m === 'restore' || m === 'default') m = 'showall';
  const policy = FS_POLICY[m];
  if (policy === undefined) return null;
  let dw = 960, dh = 540;
  if (m === 'wide' || m === 'natural') {
    
    
    const sw = PROVIDER.fs.sw || 812, sh = PROVIDER.fs.sh || 375;
    dw = Math.round(dh * (sw / sh));
    if (!(dw > 0) || !(dh > 0)) { dw = 960; dh = 540; }
  }
  return { mode: m, policy: policy, dw: dw, dh: dh };
}
function fullscreenSetState(plan) {
  PROVIDER.fs.mode = plan.mode;
  PROVIDER.fs.policy = plan.policy;
  PROVIDER.fs.designW = plan.dw;
  PROVIDER.DW = plan.dw; PROVIDER.DH = plan.dh;
  const vp = PROVIDER.vp;
  providerSetViewport(vp.x, vp.y, vp.w, vp.h, plan.dw, plan.dh);
}
function fullscreenCall(plan, tag) {
  try {
    const b = PROVIDER.base;
    if (!b) throw new Error('module base unavailable');
    if (!PROVIDER.fs.fn) {
      PROVIDER.fs.fn = new NativeFunction(
        b.add(OFFSETS.func.setDesignResolution), 'void', ['pointer']);
    }
    
    
    const evt = Memory.alloc(24);
    evt.writePointer(b.add(OFFSETS.vtable.ResolutionEvent));
    evt.add(8).writeU32(plan.dw >>> 0);
    evt.add(12).writeU32(plan.dh >>> 0);
    evt.add(16).writeU32(plan.policy >>> 0);
    PROVIDER.fs.fn(evt);
    PROVIDER.fs.applied++;
    PROVIDER.fs.last = plan.mode + ':' + plan.policy + ' ' + plan.dw + 'x' + plan.dh;
    console.log('[cheat] fullscreen ' + tag + ' ' + plan.mode + ' ' + plan.dw + 'x' + plan.dh + ' policy=' + plan.policy);
  } catch (e) {
    PROVIDER.fs.last = 'err ' + e;
    console.log('[cheat] fullscreen err ' + e);
  }
}
function fullscreenApply(mode) {
  fullscreenReadScreen();
  const plan = fullscreenPlan(mode);
  if (!plan) return PROVIDER.fs.mode;
  fullscreenSetState(plan);
  if (typeof ObjC !== 'undefined' && ObjC.available) {
    ObjC.schedule(ObjC.mainQueue, function () { fullscreenCall(plan, 'apply'); });
  } else {
    fullscreenCall(plan, 'apply');
  }
  return plan.mode;
}


const _fsBoot = { fn: false, layout: false, timer: 0, queued: false, done: false, layoutAt: 0 };
function tryInstallFullscreenBoot() {
  if (_fsBoot.fn && _fsBoot.layout) return true;
  let m = null;
  try { m = Process.enumerateModules().find(function (x) { return x.name === 'MilkChoco'; }) || null; } catch (e) {}
  if (!m) {
    if (!_fsBoot.timer) _fsBoot.timer = setInterval(function () { tryInstallFullscreenBoot(); }, 50);
    return false;
  }
  PROVIDER.base = m.base;
  
  
  if (!_fsBoot.fn) {
    try {
      Interceptor.attach(m.base.add(OFFSETS.func.setDesignResolution), {
        onEnter: function (args) {
          const evt = args[0];
          let oldW = -1, oldH = -1, oldP = -1;
          try {
            oldW = evt.add(8).readU32(); oldH = evt.add(12).readU32(); oldP = evt.add(16).readU32();
          } catch (e) {}
          const plan = fullscreenPlan(PROVIDER.fs.mode);
          if (!plan || evt.isNull()) return;
          try {
            evt.add(8).writeU32(plan.dw >>> 0);
            evt.add(12).writeU32(plan.dh >>> 0);
            evt.add(16).writeU32(plan.policy >>> 0);
          } catch (e) { return; }
          _fsBoot.done = true;
          PROVIDER.fs.bootHits++;
          PROVIDER.fs.bootLast = plan.mode + ':' + plan.policy + ' ' + plan.dw + 'x' + plan.dh +
            ' from ' + oldW + 'x' + oldH + ' p' + oldP;
          fullscreenSetState(plan);
          if (PROVIDER.fs.bootHits <= 4) {
            console.log('[cheat] fullscreen boot rewrite ' + PROVIDER.fs.bootLast);
          }
        }
      });
      _fsBoot.fn = true;
      PROVIDER.fs.bootHook++;
      console.log('[cheat] fullscreen boot hook armed');
    } catch (e) { console.log('[cheat] fullscreen boot hook err ' + e); }
  }
  if (!_fsBoot.layout) {
    try {
      Interceptor.attach(m.base.add(OFFSETS.func.layoutSubviews), {
        onEnter: function () {
          if (_fsBoot.done || Date.now() - _fsBoot.layoutAt < 5000) return;
          _fsBoot.layoutAt = Date.now();
          fullscreenReadScreen();
          const plan = fullscreenPlan(PROVIDER.fs.mode);
          if (!plan) return;
          fullscreenSetState(plan);
          _fsBoot.done = true;
          fullscreenCall(plan, 'layout');
        }
      });
      _fsBoot.layout = true;
      PROVIDER.fs.layoutHook++;
      console.log('[cheat] fullscreen layout hook armed');
    } catch (e) { console.log('[cheat] fullscreen layout hook err ' + e); }
  }
  if (!_fsBoot.queued) {
    _fsBoot.queued = true;
    const bootCall = function () {
      if (_fsBoot.done) return;
      _fsBoot.done = true;
      fullscreenReadScreen();
      const plan = fullscreenPlan(PROVIDER.fs.mode);
      if (plan) { fullscreenSetState(plan); fullscreenCall(plan, 'boot'); }
    };
    if (typeof ObjC !== 'undefined' && ObjC.available) ObjC.schedule(ObjC.mainQueue, bootCall);
    else setTimeout(bootCall, 0);
  }
  if (_fsBoot.fn && _fsBoot.layout && _fsBoot.timer) {
    clearInterval(_fsBoot.timer);
    _fsBoot.timer = 0;
  }
  return _fsBoot.fn && _fsBoot.layout;
}
tryInstallFullscreenBoot();
function providerRefreshViewport() {
  if (typeof ObjC === 'undefined' || !ObjC.available) return;
  const now = Date.now();
  if (now - (PROVIDER._vpPollT || 0) < 500) return;
  PROVIDER._vpPollT = now;
  try {
    ObjC.schedule(ObjC.mainQueue, function () {
      try {
        const b = ObjC.classes.UIScreen.mainScreen().bounds();
        const x = Number(b[0][0]) || 0, y = Number(b[0][1]) || 0;
        const w = Number(b[1][0]) || 812, h = Number(b[1][1]) || 375;
        const vp = PROVIDER.vp;
        if (vp.x !== x || vp.y !== y || vp.w !== w || vp.h !== h) {
          providerSetViewport(x, y, w, h, PROVIDER.DW, PROVIDER.DH);
        }
      } catch (e) {}
    });
  } catch (e) {}
}
function providerReadMatrix(cam, M) {
  
  
  try {
    const buf = cam.add(OFFSETS.camera.viewProj).readByteArray(64);
    const f32 = new Float32Array(buf);
    for (let i = 0; i < 16; i++) M[i] = f32[i];
  } catch (e) {
    for (let i = 0; i < 16; i++) M[i] = pRdF(cam, OFFSETS.camera.viewProj + i * 4);
  }
  return M;
}
function providerProject(M, x, y, z, out) {
  const cx = M[0] * x + M[4] * y + M[8] * z + M[12];
  const cy = M[1] * x + M[5] * y + M[9] * z + M[13];
  const cw = M[3] * x + M[7] * y + M[11] * z + M[15];
  if (cw <= 0.01) return null;
  const nx = cx / cw, ny = cy / cw;
  const dx = (nx * 0.5 + 0.5) * PROVIDER.DW;
  const dy = (1 - (ny * 0.5 + 0.5)) * PROVIDER.DH;
  const o = out || {};
  o.x = PROVIDER._ox + dx * PROVIDER._sx;
  o.y = PROVIDER._oy + dy * PROVIDER._sy;
  o.depth = cw;
  return o;
}

function providerTick() {
  if (!PROVIDER.ready) return;
  const now = Date.now();
  try {
    
    const sp = localChar();
    if (sp && !sp.isNull() && userReadable(sp, null)) PROVIDER.self = sp;

    providerRefreshViewport();
    let cam = providerGlobalCam();
    if (cam && (!PROVIDER.cam || !cam.equals(PROVIDER.cam))) {
      PROVIDER.cam = cam; PROVIDER.lastCamScan = now;
    } else if (!cam) {
      cam = PROVIDER.cam;
      if (cam) { try { if (!cam.readPointer().equals(PROVIDER.camAp)) cam = null; } catch (e) { cam = null; } }
    }
    if (!PROVIDER.userKeys.length) { ESP.players.length = 0; return; }
    if (!cam) return;
    
    if (now - PROVIDER.lastSeen > 2000) {
      PROVIDER.users = {};
      PROVIDER.userKeys.length = 0;
      PROVIDER._matchSince = 0;
      PROVIDER.nameCache = {};
      PROVIDER.cam = null;
      PROVIDER._posF = {};
      ESP.players.length = 0;
      return;
    }
    
    if (now - (PROVIDER._pruneT || 0) > 1000) {
      PROVIDER._pruneT = now;
      const keys = PROVIDER.userKeys;
      for (let ki = keys.length - 1; ki >= 0; ki--) {
        const key = keys[ki];
        if (now - (PROVIDER.seen[key] || 0) > 2500) {
          keys.splice(ki, 1);
          delete PROVIDER.users[key];
          delete PROVIDER.nameCache[key];
          delete PROVIDER._holeOrig[key];
          delete PROVIDER._posF[key];
          delete PROVIDER.seen[key];
        }
      }
    }
    if (!PROVIDER.userKeys.length) { ESP.players.length = 0; return; }

    const M = providerReadMatrix(cam, PROVIDER._M);
    providerUpdateFovFromMatrix(M);
    const self = liveSelf(true) || PROVIDER.self;
    if (!self || self.isNull()) return;
    const sx = pRdF(self, OFFSETS.user.worldX), sy = pRdF(self, OFFSETS.user.worldY), sz = pRdF(self, OFFSETS.user.worldZ);
    let selfTeam = -1;
    try { selfTeam = self.add(OFFSETS.user.team).readU8(); } catch (e) {}
    
    PROVIDER._trT = PROVIDER._trT || [];
    PROVIDER._trX = PROVIDER._trX || [];
    PROVIDER._trZ = PROVIDER._trZ || [];
    PROVIDER._trT.push(now); PROVIDER._trX.push(sx); PROVIDER._trZ.push(sz);
    if (PROVIDER._trT.length > 40) { PROVIDER._trT.shift(); PROVIDER._trX.shift(); PROVIDER._trZ.shift(); }
    if (PROVIDER._trT.length > 4) {
      const a0 = 0, b0 = PROVIDER._trT.length - 1;
      const dt = (PROVIDER._trT[b0] - PROVIDER._trT[a0]) / 1000;
      PROVIDER._dbg.vel = dt > 0.05 ? Math.hypot(PROVIDER._trX[b0] - PROVIDER._trX[a0], PROVIDER._trZ[b0] - PROVIDER._trZ[a0]) / dt : 0;
    }

    const out = ESP.players || (ESP.players = []);
    const pr = PROVIDER._pr || (PROVIDER._pr = {});
    const ph = PROVIDER._ph || (PROVIDER._ph = {});
    let n = 0;
    const keys = PROVIDER.userKeys;
    for (let ki = 0; ki < keys.length; ki++) {
      const k = keys[ki];
      const u = PROVIDER.users[k];
      if (!u || u.equals(self)) continue;
      let hp = -1, team = -1;
      try { hp = u.add(OFFSETS.user.hp).readS16(); } catch (e) {}
      try { team = u.add(OFFSETS.user.team).readU8(); } catch (e) {}
      if (hp <= 0) continue;                          
      if (ESP.teamMode === 'enemy' && selfTeam >= 0 && team === selfTeam) continue; 
      const G = PROVIDER.guns;
      if (G.aifreeze) {
        let fz = PROVIDER._freeze[k];
        if (!fz) {
          fz = PROVIDER._freeze[k] = {
            x: pRdF(u, OFFSETS.user.worldX), y: pRdF(u, OFFSETS.user.worldY), z: pRdF(u, OFFSETS.user.worldZ)
          };
        }
        try {
          u.add(OFFSETS.user.worldX).writeFloat(fz.x);
          u.add(OFFSETS.user.worldY).writeFloat(fz.y);
          u.add(OFFSETS.user.worldZ).writeFloat(fz.z);
        } catch (e) {}
      } else if (PROVIDER._freeze[k]) {
        delete PROVIDER._freeze[k];
      }
      try {
        const sp = u.add(OFFSETS.user.sprite).readPointer();
        if (!sp.isNull()) PROVIDER._spriteTeams[sp.toString()] = team;
      } catch (e) {}
      const fp = filteredPos(k,
        pRdF(u, OFFSETS.user.worldX), pRdF(u, OFFSETS.user.worldY), pRdF(u, OFFSETS.user.worldZ), now);
      const x = fp.x, y = fp.y, z = fp.z;
      let nc = PROVIDER.nameCache[k];
      if (!nc || now - nc.t > 500 || !nc.s) {
        let pname = '';
        try { pname = rdStdStr(u.add(OFFSETS.user.name2)) || ''; } catch (e) {}
        nc = PROVIDER.nameCache[k] || (PROVIDER.nameCache[k] = { t: 0, s: '' });
        nc.t = now; nc.s = pname;
      }
      if (!providerProject(M, x, y, z, pr)) continue;
      const chEff = PROVIDER.charH;
      if (!providerProject(M, x, y + chEff, z, ph)) continue; 
      const h = Math.abs(ph.y - pr.y) * ESP.boxScale;
      const cx = (pr.x + ph.x) / 2;
      const cy = (pr.y + ph.y) / 2;
      const dist = Math.sqrt((x - sx) * (x - sx) + (y - sy) * (y - sy) + (z - sz) * (z - sz));
      const hh = Math.max(4, Math.min(800, h));       
      const o = out[n] || (out[n] = {});
      o.key = k;
      o.x = cx; o.y = cy;
      o.w = Math.max(4, Math.min(800, hh * 0.5)); o.h = hh;
      o.name = nc.s; o.hp = hp > 0 ? hp : undefined; o.maxhp = undefined;
      o.team = team; o.dist = dist;
      const vp = PROVIDER.vp;
      o.onScreen = cx >= vp.x && cx <= vp.x + vp.w && cy >= vp.y && cy <= vp.y + vp.h;
      o.depth = pr.depth;
      n++;
    }
    out.length = n;
  } catch (e) {
    if (!PROVIDER._err) { PROVIDER._err = true; console.log('[esp-prov] err ' + e + ' ' + (e && e.stack)); }
  }
}

/* ---------- aimbot: write the real Cloud::CameraData globals ----------
 *   base+0x548501C = CameraAngleX (yaw, rad)    base+0x5485020 = CameraAngleY (pitch, rad)
 *   camera forward = (sin X cos Y, sin Y, cos X cos Y)
 *   => X = atan2(dx, dz), Y = asin(dy) for a desired direction (dx,dy,dz). */
function camFns() {
  if (!PROVIDER._camFn) {
    const b = PROVIDER.base;
    PROVIDER._camFn = {
      getX: new NativeFunction(b.add(OFFSETS.func.getCameraAngleX), 'float', []),
      getY: new NativeFunction(b.add(OFFSETS.func.getCameraAngleY), 'float', []),
      setX: new NativeFunction(b.add(OFFSETS.func.setCameraAngleX), 'void', ['float']),
      setY: new NativeFunction(b.add(OFFSETS.func.setCameraAngleY), 'void', ['float']),
    };
  }
  return PROVIDER._camFn;
}
function aimOrigin(self) {
  // IDA sub_1001AD244 / sub_1001ADBA8: the attack vector starts at the
  // shooter position plus a fixed 9.0 muzzle-height constant from 0x1007B0D1C.
  
  let muzzle = 9.0;
  try { muzzle = nfn(OFFSETS.func.aimHeight, 'float', [])(); } catch (e) { muzzle = 9.0; }
  if (!isFinite(muzzle) || Math.abs(muzzle) > 100) muzzle = 9.0;
  return [
    pRdF(self, OFFSETS.user.worldX),
    pRdF(self, OFFSETS.user.worldY) + muzzle,
    pRdF(self, OFFSETS.user.worldZ),
    muzzle
  ];
}
function aimTick() {
  const A = PROVIDER.aim;
  if (!A.on) {
    PROVIDER._lastTarget = null; PROVIDER._lockPtr = ptr(0); PROVIDER._lockKey = null;
    PROVIDER._aimPrev = 0; return;
  }
  if (!matchActive()) {
    PROVIDER._lastTarget = null; PROVIDER._dbg.packetSkip++;
    return;
  }
  const now = Date.now();
  if (now - PROVIDER._aimT < 20) return;
  const dt = Math.max(16, Math.min(120, now - (PROVIDER._aimPrev || (now - 30))));
  PROVIDER._aimPrev = now;
  PROVIDER._aimT = now;
  const AD = PROVIDER._dbg.aim;
  AD.n = 0; AD.ring = 0; AD.team = 0; AD.dead = 0; AD.dist = 0; AD.hp = 0; AD.wrote = 0; AD.clamped = 0;
  try {
    const cam = providerActiveCam();
    if (!cam) return;
    PROVIDER.cam = cam;
    const self = liveSelf(true);
    if (!self) return;
    const eye = aimOrigin(self);
    const ex = eye[0], ey = eye[1], ez = eye[2];
    AD.muzzle = eye[3];
    const M = providerReadMatrix(cam, PROVIDER._AM);
    const fc = PROVIDER.fovCircle;
    if (!fc || fc.r <= 1) return;
    let selfTeam = -1; try { selfTeam = self.add(OFFSETS.user.team).readU8(); } catch (e) {}
    const partH = { head: 0.95, neck: 0.75, body: 0.45 }[A.part] != null ? { head: 0.95, neck: 0.75, body: 0.45 }[A.part] : 0.95;
    let curX = 0, curY = 0;
    try { const f = camFns(); curX = f.getX(); curY = f.getY(); } catch (e) {
      curX = pRdF(PROVIDER.base, OFFSETS.global.camAngleX);
      curY = pRdF(PROVIDER.base, OFFSETS.global.camAngleY);
    }
    if (!isFinite(curX) || !isFinite(curY)) { curX = 0; curY = 0; }
    let best = null;
    const candidates = [];
    const pr = {};
    const akeys = PROVIDER.userKeys;
    for (let ki = 0; ki < akeys.length; ki++) {
      const k = akeys[ki], u = PROVIDER.users[k];
      if (!u || u.equals(self)) continue;
      AD.n++;
      let tm = -1; try { tm = u.add(OFFSETS.user.team).readU8(); } catch (e) {}
      if (selfTeam >= 0 && tm === selfTeam) { AD.team++; continue; }
      let hp = -1; try { hp = u.add(OFFSETS.user.hp).readS16(); } catch (e) {}
      if (hp <= 0) { AD.dead++; continue; }
      const fp = filteredPos(k,
        pRdF(u, OFFSETS.user.worldX), pRdF(u, OFFSETS.user.worldY), pRdF(u, OFFSETS.user.worldZ), now);
      const x = fp.x, y = fp.y + PROVIDER.charH * partH, z = fp.z;
      if (!providerProject(M, x, y, z, pr)) continue;
      const sr = Math.hypot(pr.x - fc.x, pr.y - fc.y);
      if (sr > fc.r) { AD.ring++; continue; }
      let dx = x - ex, dy = y - ey, dz = z - ez;
      const d = Math.hypot(dx, dy, dz) || 1; dx /= d; dy /= d; dz /= d;
      if (A.when === 'dist' && d > A.dist) { AD.dist++; continue; }
      if (A.when === 'hp' && hp > A.hp) { AD.hp++; continue; }
      let score;
      if (A.target === 'cross') score = sr;
      else if (A.target === 'lowhp') score = hp;
      else score = d;
      // IDA 0x1001AD244: origin = shooter + 9.0m, range vector =
      
      
      const horiz = Math.hypot(dx, dz) || 1;
      const targetX = Math.atan2(dx, dz);
      const targetY = Math.atan2(dy, horiz);
      const rec = { u: u, score: score, wx: targetX, wy: targetY, d: d, hp: hp, sr: sr, sx: pr.x, sy: pr.y,
                    dx: dx, dy: dy, dz: dz, horiz: horiz };
      candidates.push(rec);
      if (!best || rec.score < best.score) best = rec;
    }
    if (!best) {
      if (now - PROVIDER._lockT < 400) return;
      PROVIDER._lastTarget = null; PROVIDER._lockPtr = ptr(0); PROVIDER._lockKey = null;
      return;
    }
    if (now - PROVIDER._lockT < 600) {
      const locked = candidates.find(function (r) { return r.u.equals(PROVIDER._lockPtr); });
      if (locked) {
        const margin = A.target === 'lowhp' ? 18 : 6;
        if (locked.score <= best.score + margin) best = locked;
        else PROVIDER._lockPtr = best.u;
        PROVIDER._lockT = now;
      } else {
        PROVIDER._lockPtr = best.u; PROVIDER._lockT = now;
      }
    } else {
      PROVIDER._lockPtr = best.u; PROVIDER._lockT = now;
    }
    const speed = Math.max(0.05, Math.min(1, A.speed));
    const tau = 220 - 190 * speed;
    const sp = 1 - Math.exp(-dt / Math.max(30, tau));
    const maxStep = 0.02 + 0.10 * speed;
    let dX = best.wx - curX;
    while (dX > Math.PI) dX -= 2 * Math.PI;
    while (dX < -Math.PI) dX += 2 * Math.PI;
    if (dX > maxStep) dX = maxStep;
    if (dX < -maxStep) dX = -maxStep;
    let stepX = dX * sp;
    if (Math.abs(stepX) < 0.0008) stepX = 0;
    const nX = curX + stepX;
    let dY = best.wy - curY;
    if (dY > maxStep) dY = maxStep;
    if (dY < -maxStep) dY = -maxStep;
    let stepY = dY * sp;
    if (Math.abs(stepY) < 0.0008) stepY = 0;
    let nY = curY + stepY;
    // IDA 0x1001AD244 clamps the effective pitch at sub_1007B0D30() = 1.05.
    if (nY > 1.05) { nY = 1.05; AD.clamped = 1; }
    if (nY < -1.4) { nY = -1.4; AD.clamped = 1; }
    if (stepX !== 0 || stepY !== 0) {
      try { const f = camFns(); f.setX(nX); f.setY(nY); } catch (e) {
        try { PROVIDER.base.add(OFFSETS.global.camAngleX).writeFloat(nX); } catch (e2) {}
        try { PROVIDER.base.add(OFFSETS.global.camAngleY).writeFloat(nY); } catch (e2) {}
      }
    }
    AD.wrote = (stepX !== 0 || stepY !== 0) ? 1 : 0; AD.sx = best.sx; AD.sy = best.sy;
    AD.curX = curX; AD.curY = curY; AD.wantX = best.wx; AD.wantY = best.wy;
    AD.dy = best.dy; AD.horiz = best.horiz; AD.outX = nX; AD.outY = nY;
    PROVIDER._lastTarget = { dist: best.d, ang: best.sr / fc.r, hp: best.hp, x: best.sx, y: best.sy };
  } catch (e) { console.log('[aim] err ' + e); }
}

function providerUpdateFovFromMatrix(M) {
  const A = PROVIDER.aim;
  if (!A || !A.fov || !M) { PROVIDER.fovCircle = null; return; }
  const fx = Math.hypot(M[0], M[4], M[8]) || 1;
  const fy = Math.hypot(M[1], M[5], M[9]) || 1;
  if (!PROVIDER._fy0 && isFinite(fy) && fy > 0) PROVIDER._fy0 = fy;
  const zoom = PROVIDER._fy0 ? Math.max(0.25, Math.min(32, fy / PROVIDER._fy0)) : 1;
  
  
  const cx = PROVIDER.vp.x + PROVIDER.vp.w * 0.5;
  const cy = PROVIDER.vp.y + PROVIDER.vp.h * 0.5;
  const th = Math.min(60, Math.max(1, A.fov)) * Math.PI / 180;
  const r = 0.5 * Math.min(PROVIDER.vp.w, PROVIDER.vp.h) * Math.tan(th);
  PROVIDER.fovCircle = { x: cx, y: cy, r: r, rx: r, ry: r, zoom: zoom };
  PROVIDER._dbg.zoom = zoom;
}
function updateFovCircle() {
  if (!PROVIDER.cam) { PROVIDER.fovCircle = null; return; }
  providerUpdateFovFromMatrix(PROVIDER._M);
}


/* ---------- player size: scale the sprite node (UserInfor+0x1D0, scale +0x40/44/48)
 *   psizeon OFF -> KHÔNG đụng vào scale, để nguyên gốc.
 *   psizeon ON  -> scale = base * size (đúng giá trị người dùng chỉnh). */
function tickPlayerSize() {
  const G = PROVIDER.guns;
  if (!matchActive()) return;
  const self = liveSelf(true) || localChar();
  const seen = {};
  
  const skeys = PROVIDER.userKeys;
  for (let ki = 0; ki < skeys.length; ki++) {
    const k = skeys[ki], u = PROVIDER.users[k];
    if (!u || u.equals(self) || !userReadable(u, true) || !trackedUser(u)) continue;
    let node = ptr(0);
    try { node = u.add(OFFSETS.user.sprite).readPointer(); } catch (e) { continue; }
    if (node.isNull()) continue;
    const key = node.toString();
    seen[key] = true;
    if (!G.psizeon || !matchActive()) {
      if (PROVIDER._sizeBase[key] === undefined) {
        try { const b = node.add(OFFSETS.user.spriteScaleX).readFloat(); if (b > 0.01 && b <= 10) PROVIDER._sizeBase[key] = b; } catch (e) {}
      }
      
      if (PROVIDER._sizeTouched && PROVIDER._sizeBase[key] !== undefined) {
        const b = PROVIDER._sizeBase[key];
        try {
          node.add(OFFSETS.user.spriteScaleX).writeFloat(b);
          node.add(OFFSETS.user.spriteScaleY).writeFloat(b);
          node.add(OFFSETS.user.spriteScaleZ).writeFloat(b);
          PROVIDER._dbg.psR++;
        } catch (e) {}
      }
      continue;
    }
    
    const base = PROVIDER._sizeBase[key];
    if (base === undefined) continue;
    const target = base * G.size;
    try {
      node.add(OFFSETS.user.spriteScaleX).writeFloat(target);
      node.add(OFFSETS.user.spriteScaleY).writeFloat(target);
      node.add(OFFSETS.user.spriteScaleZ).writeFloat(target);
      PROVIDER._sizeTouched = true; PROVIDER._dbg.psW++;
    } catch (e) {}
  }
  if (!G.psizeon || !matchActive()) PROVIDER._sizeTouched = false;
  PROVIDER._dbg.psBase = Object.keys(PROVIDER._sizeBase).length;
  for (const key of Object.keys(PROVIDER._sizeBase)) {
    if (!seen[key]) delete PROVIDER._sizeBase[key];
  }
}


function respawnLog(why, extra) {
  const now = Date.now();
  if (PROVIDER._respLogT && now - PROVIDER._respLogT < 1200) return;
  PROVIDER._respLogT = now;
  PROVIDER._dbg.respawnLast = why;
  console.log('[cheat] auto-respawn skip ' + why + (extra ? ' ' + extra : ''));
}
function tickRespawn() {
  const now = Date.now();
  if (!PROVIDER.guns.respawn) {
    PROVIDER._deadT = 0;
    PROVIDER._respawnReq = null;
    PROVIDER._respawnAliveSince = 0;
    return;
  }
  const alive = liveSelf(true);
  if (alive) {
    PROVIDER._deadT = 0;
    if (!PROVIDER._respawnAliveSince) PROVIDER._respawnAliveSince = now;
    if (now - PROVIDER._respawnAliveSince > 600) {
      PROVIDER._respawnReq = null;
      PROVIDER._respawnAliveSince = 0;
    }
    return;
  }
  PROVIDER._respawnAliveSince = 0;
  if (!matchActive()) {
    PROVIDER._deadT = 0;
    PROVIDER._respawnReq = null;
    PROVIDER._dbg.respawnSkip = (PROVIDER._dbg.respawnSkip || 0) + 1;
    respawnLog('no match', 'users=' + PROVIDER.userKeys.length + ' age=' + (now - (PROVIDER.lastSeen || 0)) + ' leave=' + leaveFlag());
    return;
  }
  const self = liveSelf(false);
  if (!self) {
    PROVIDER._dbg.respawnSkip = (PROVIDER._dbg.respawnSkip || 0) + 1;
    PROVIDER._dbg.respawnStale = (PROVIDER._dbg.respawnStale || 0) + 1;
    respawnLog('no self', 'global=' + (function () { try { return localChar(); } catch (e) { return 'err'; } })());
    return;
  }
  const raw = localChar();
  if (raw && !raw.isNull() && !userReadable(raw, false)) {
    PROVIDER._dbg.respawnCoord = (PROVIDER._dbg.respawnCoord || 0) + 1;
  }
  const key = self.toString();
  let deadHp = -1;
  try { deadHp = self.add(OFFSETS.user.hp).readS16(); } catch (e) {}
  if (!PROVIDER._deadLogT || now - PROVIDER._deadLogT > 2000) {
    PROVIDER._deadLogT = now;
    console.log('[cheat] auto-respawn dead hp=' + deadHp + ' self=' + key);
  }
  if (PROVIDER._respawnReq && now - PROVIDER._respawnReq.at > 9000) PROVIDER._respawnReq = null;
  if (PROVIDER._respawnReq && PROVIDER._respawnReq.key !== key) PROVIDER._respawnReq = null;
  if (PROVIDER._respawnReq) return;
  if (!PROVIDER._deadT) PROVIDER._deadT = now;
  if (now - PROVIDER._deadT < 1200) return;
  if (now - (PROVIDER._respT || 0) < 4000) return;
  PROVIDER._respT = now;
  PROVIDER._respawnSeq = (PROVIDER._respawnSeq || 0) + 1;
  const seq = PROVIDER._respawnSeq;
  PROVIDER._respawnReq = { key: key, at: now, seq: seq };
  PROVIDER._dbg.respawnArm = (PROVIDER._dbg.respawnArm || 0) + 1;
  console.log('[cheat] auto-respawn arm ' + key + ' seq=' + seq);
  const send = function () {
    const req = PROVIDER._respawnReq;
    if (!req || req.seq !== seq || !PROVIDER.guns.respawn) return;
    if (!matchActive()) { PROVIDER._respawnReq = null; return; }
    const cur = liveSelf(false);
    if (!cur || cur.toString() !== key) {
      PROVIDER._respawnReq = null;
      PROVIDER._dbg.respawnStale = (PROVIDER._dbg.respawnStale || 0) + 1;
      console.log('[cheat] auto-respawn stale drop ' + key + ' seq=' + seq);
      return;
    }
    try {
      const a1 = actionListObject();
      guardActionListObject(a1);
      if (clearActionList(a1)) console.log('[cheat] action-list cleared before respawn seq=' + seq);
      new NativeFunction(PROVIDER.base.add(OFFSETS.func.respawn), 'int64', [])();
      PROVIDER._dbg.respawnCall = (PROVIDER._dbg.respawnCall || 0) + 1;
      console.log('[cheat] auto-respawn ' + key + ' seq=' + seq);
    } catch (e) {
      PROVIDER._respawnReq = null;
      PROVIDER._dbg.respawnErr = (PROVIDER._dbg.respawnErr || 0) + 1;
      console.log('[cheat] auto-respawn err ' + e);
    }
  };
  if (typeof ObjC !== 'undefined' && ObjC.available) ObjC.schedule(ObjC.mainQueue, send);
  else send();
}


function tickBlackhole() {
  const G = PROVIDER.guns;
  const self = liveSelf(true);
  if (!self) return;

  if (!G.hole || !matchActive()) {
    if (!PROVIDER._holeTouched) return;
    const orig = PROVIDER._holeOrig;
    for (const k of Object.keys(orig)) {
      const o = orig[k], u = PROVIDER.users[k];
      if (!u || !o || !userReadable(u, true) || !trackedUser(u)) continue;
      try {
        u.add(OFFSETS.user.worldX).writeFloat(o.x);
        u.add(OFFSETS.user.worldY).writeFloat(o.y);
        u.add(OFFSETS.user.worldZ).writeFloat(o.z);
      } catch (e) {}
    }
    PROVIDER._holeOrig = {};
    PROVIDER._holeTouched = false;
    PROVIDER._dbg.hole = 0;
    return;
  }

  const sx = pRdF(self, OFFSETS.user.worldX), sy = pRdF(self, OFFSETS.user.worldY), sz = pRdF(self, OFFSETS.user.worldZ);
  const ax = pRdF(PROVIDER.base, OFFSETS.global.camAngleX);
  const ay = pRdF(PROVIDER.base, OFFSETS.global.camAngleY);
  const d = Math.max(0.3, Math.min(20, G.holed || 3.0));
  
  const cx = sx + Math.sin(ax) * Math.cos(ay) * d;
  const cy = sy + Math.sin(ay) * d;
  const cz = sz + Math.cos(ax) * Math.cos(ay) * d;

  let selfTeam = -1;
  try { selfTeam = self.add(OFFSETS.user.team).readU8(); } catch (e) {}
  let i = 0;
  const hkeys = PROVIDER.userKeys;
  for (let ki = 0; ki < hkeys.length; ki++) {
    const k = hkeys[ki], u = PROVIDER.users[k];
    if (!u || u.equals(self) || !userReadable(u, true) || !trackedUser(u)) continue;
    let team = -1;
    try { team = u.add(OFFSETS.user.team).readU8(); } catch (e) {}
    if (selfTeam >= 0 && team === selfTeam) continue;   
    if (!PROVIDER._holeOrig[k]) {
      PROVIDER._holeOrig[k] = {
        x: pRdF(u, OFFSETS.user.worldX),
        y: pRdF(u, OFFSETS.user.worldY),
        z: pRdF(u, OFFSETS.user.worldZ)
      };
    }
    const ang = (i++) * 2.399963;                       
    const r = 0.35;                                     
    try {
      u.add(OFFSETS.user.worldX).writeFloat(cx + Math.cos(ang) * r);
      u.add(OFFSETS.user.worldY).writeFloat(cy);
      u.add(OFFSETS.user.worldZ).writeFloat(cz + Math.sin(ang) * r);
    } catch (e) {}
  }
  PROVIDER._holeTouched = true;
  PROVIDER._dbg.hole = i;
}



const MILK_MAPS = (OFFSETS.global.milkMaps || [3, 21, 24, 27]);
const MILK_FLASH_DELAY = 120;
const _mf = { lastMap: -1, pendingAt: 0, fired: false, fn: null, count: 0, at: 0 };

function milkFn() {
  if (!_mf.fn) {
    _mf.fn = new NativeFunction(PROVIDER.base.add(OFFSETS.func.milkCan), 'void', ['pointer', 'uint8']);
  }
  return _mf.fn;
}
function fireMilkNow() {
  const self = liveSelf(true);
  if (!self) return false;
  let ok = 0;
  try {
    const f = milkFn();
    for (let s = 0; s < 4; s++) { try { f(self, s); ok++; } catch (e) {} }
  } catch (e) { return false; }
  _mf.count = ok; _mf.at = Date.now();
  PROVIDER._dbg.milkFire = ok;
  try { console.log('[cheat] milk flash fired slots=' + ok); } catch (e) {}
  return ok > 0;
}
function tickMilkFlash() {
  const G = PROVIDER.guns;
  if (!G.milkflash) { _mf.lastMap = -1; _mf.pendingAt = 0; _mf.fired = false; return; }
  if (!matchActive()) { _mf.lastMap = -1; _mf.pendingAt = 0; _mf.fired = false; return; }
  let map = -1;
  try { map = PROVIDER.base.add(OFFSETS.global.mapType).readU8(); } catch (e) { return; }
  PROVIDER._dbg.milkMap = map;
  const isMilk = MILK_MAPS.indexOf(map) >= 0;
  const now = Date.now();
  if (!isMilk) { _mf.lastMap = map; _mf.pendingAt = 0; _mf.fired = false; return; }
  const wasMilk = MILK_MAPS.indexOf(_mf.lastMap) >= 0;
  if (!wasMilk) {
    if (_mf.pendingAt === 0) _mf.pendingAt = now + MILK_FLASH_DELAY;
    _mf.fired = false;
  }
  if (_mf.pendingAt > 0 && !_mf.fired && now >= _mf.pendingAt) {
    fireMilkNow();
    _mf.fired = true;
    _mf.pendingAt = 0;
  }
  _mf.lastMap = map;
  if (G.bottleauto && isMilk && now - (PROVIDER._bottle.at || 0) > 2500) {
    PROVIDER._bottle.at = now;
    firePacket('bottlefire');
  }
}


const _opacityFn = {};
function tickEnemyFade() {
  const G = PROVIDER.guns;
  if (!G.fadeenemy || !matchActive()) return;
  if (typeof ObjC === 'undefined' || !ObjC.available) return;
  let fn = _opacityFn.set;
  if (!fn) {
    try { fn = _opacityFn.set = new NativeFunction(PROVIDER.base.add(OFFSETS.func.setOpacity), 'void', ['pointer', 'uint8']); }
    catch (e) { return; }
  }
  let st = -1;
  const self = liveSelf(true);
  try { if (self) st = self.add(OFFSETS.user.team).readU8(); } catch (e) {}
  const a = Math.round(Math.max(0, Math.min(1, G.fadealpha)) * 255);
  ObjC.schedule(ObjC.mainQueue, function () {
    for (const key in PROVIDER._spriteTeams) {
      const tm = PROVIDER._spriteTeams[key];
      if (tm === st || st < 0) continue;
      try { fn(ptr(key), a); } catch (e) {}
    }
  });
}

function tpFail(why) {
  PROVIDER._dbg.tpReject = (PROVIDER._dbg.tpReject || 0) + 1;
  PROVIDER._dbg.tpLast = why;
  console.log('[cheat] tp reject ' + why);
  return false;
}


function teleportNearest() {
  const now = Date.now();
  if (!matchActive()) return tpFail('no match');
  if (PROVIDER._respawnReq && now - PROVIDER._respawnReq.at < 8000) return tpFail('respawn pending');
  const self = liveSelf(true);
  if (!self) {
    PROVIDER._dbg.tpStale = (PROVIDER._dbg.tpStale || 0) + 1;
    return tpFail('no live self');
  }
  const sx = pRdF(self, OFFSETS.user.worldX), sy = pRdF(self, OFFSETS.user.worldY), sz = pRdF(self, OFFSETS.user.worldZ);
  let selfTeam = -1;
  try { selfTeam = self.add(OFFSETS.user.team).readU8(); } catch (e) {}
  let bx = 0, by = 0, bz = 0, bestD = Infinity, found = false;
  let rejectWhy = 'no enemy';
  const tkeys = PROVIDER.userKeys;
  for (let ki = 0; ki < tkeys.length; ki++) {
    const k = tkeys[ki], u = PROVIDER.users[k];
    if (!u || u.equals(self)) continue;
    if (!userReadable(u, true)) {
      PROVIDER._dbg.tpCoord = (PROVIDER._dbg.tpCoord || 0) + 1;
      rejectWhy = 'invalid coord';
      continue;
    }
    if (!trackedUser(u)) {
      PROVIDER._dbg.tpStale = (PROVIDER._dbg.tpStale || 0) + 1;
      rejectWhy = 'stale target';
      continue;
    }
    let team = -1; try { team = u.add(OFFSETS.user.team).readU8(); } catch (e) {}
    if (selfTeam >= 0 && team === selfTeam) { rejectWhy = 'same team'; continue; }
    const x = pRdF(u, OFFSETS.user.worldX), y = pRdF(u, OFFSETS.user.worldY), z = pRdF(u, OFFSETS.user.worldZ);
    const dx = x - sx, dy = y - sy, dz = z - sz;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (!isFinite(d) || d < 0.5 || d > 3000) { rejectWhy = 'bad distance'; continue; }
    if (d < bestD) { bestD = d; bx = x; by = y; bz = z; found = true; }
  }
  if (!found || !isFinite(bx) || !isFinite(by) || !isFinite(bz)) return tpFail(rejectWhy);
  try {
    self.add(OFFSETS.user.worldX).writeFloat(bx);
    self.add(OFFSETS.user.worldY).writeFloat(by);
    self.add(OFFSETS.user.worldZ).writeFloat(bz);
  } catch (e) { return tpFail('write fail'); }
  try { console.log('[cheat] tp nearest ' + bestD.toFixed(1) + 'm -> ' + bx.toFixed(0) + ',' + by.toFixed(0) + ',' + bz.toFixed(0) + ' self=' + self); } catch (e) {}
  return true;
}


function nearestKnockbackTarget() {
  const self = liveSelf(true);
  if (!self) return null;
  const sx = pRdF(self, OFFSETS.user.worldX), sy = pRdF(self, OFFSETS.user.worldY), sz = pRdF(self, OFFSETS.user.worldZ);
  let selfTeam = -1;
  try { selfTeam = self.add(OFFSETS.user.team).readU8(); } catch (e) {}
  const keys = PROVIDER.userKeys || [];
  let best = null, bestD = Infinity;
  for (let i = 0; i < keys.length; i++) {
    const u = PROVIDER.users[keys[i]];
    if (!u || u.equals(self) || !userReadable(u, true) || !trackedUser(u)) continue;
    let team = -1; try { team = u.add(OFFSETS.user.team).readU8(); } catch (e) {}
    if (selfTeam >= 0 && team === selfTeam) continue;
    const dx = pRdF(u, OFFSETS.user.worldX) - sx;
    const dy = pRdF(u, OFFSETS.user.worldY) - sy;
    const dz = pRdF(u, OFFSETS.user.worldZ) - sz;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (!isFinite(d) || d < 0.5 || d > 3000) continue;
    if (d < bestD) { bestD = d; best = u; }
  }
  return best;
}

function knockbackTargets(mode) {
  if (!matchActive()) return [];
  if (mode === 'all') return aliveOthers();
  const t = nearestKnockbackTarget();
  return t ? [t] : [];
}

/* ---------- damage gate + boost ----------
 * IDA sub_100670418: X0 = scene, X1 = target, W2 = hit kind.
 * sub_100A4D0DC(target, kind, vec, seq, damage) is the packet that actually
 * tells the server to subtract HP. Gate both: calculation and packet send. */
function teamBytes(u) {
  if (!u || u.isNull()) return { f58: -1, f5a: -1 };
  let f58 = -1, f5a = -1;
  try { f58 = u.add(3928).readU8(); } catch (e) {}
  try { f5a = u.add(3930).readU8(); } catch (e) {}
  return { f58: f58, f5a: f5a };
}

function gameTeamByte(u) {
  if (!u || u.isNull()) return -1;
  try {
    if (!PROVIDER._teamFns) {
      PROVIDER._teamFns = {
        flag: new NativeFunction(PROVIDER.base.add(OFFSETS.func.isTeamModeFlag), 'uint8', []),
        mode: new NativeFunction(PROVIDER.base.add(OFFSETS.func.getMode), 'int', [])
      };
    }
    if (!PROVIDER._teamFns.flag()) {
      if (PROVIDER._teamFns.mode() === 5) return -1;
      return u.add(3928).readU8();
    }
    return u.add(3930).readU8();
  } catch (e) {
    try { return u.add(OFFSETS.user.team).readU8(); } catch (e2) { return -1; }
  }
}

function sameTeamAsSelf(target) {
  if (!target || target.isNull()) return false;
  const self = localChar();
  if (self.isNull() || target.equals(self)) return false;
  const a = gameTeamByte(target), b = gameTeamByte(self);
  return a >= 0 && a === b;
}

function blockFriendly(route, target, kind) {
  PROVIDER._dbg.friendBlock = (PROVIDER._dbg.friendBlock || 0) + 1;
  PROVIDER._dbg.friendBlockLast = {
    route: route, target: target.toString(), kind: kind,
    targetTeam: teamBytes(target), selfTeam: teamBytes(localChar())
  };
}

function installDamageHook() {
  if (PROVIDER._dmgHook) return;
  PROVIDER._dmgHook = true;
  const calc = PROVIDER.base.add(OFFSETS.func.damageCalc);
  const origCalc = new NativeFunction(calc, 'int64', ['float', 'pointer', 'pointer', 'int64']);
  Interceptor.replace(calc, new NativeCallback(function (a1, a2, a3, a4) {
    const G = PROVIDER.guns;
    const attacker = ptr(a3);
    const self = localChar();
    const r = origCalc(a1, a2, a3, a4);
    const eq2 = !self.isNull() && ptr(a2).equals(self);
    const eq3 = !self.isNull() && attacker.equals(self);
    let out = r;
    let mul = 1;
    if (r > 0 && (eq2 || eq3)) {
      if ((a4 & 3) === 2 && G.headshot > 0) mul = G.headshot;
      else if ((a4 & 3) === 1 && G.bodyshoton && G.bodyshot > 0) mul = G.bodyshot;
      else if ((a4 & 3) >= 3 && G.skilldmgon && G.skilldmg > 0) mul = G.skilldmg;
    }
    if (G.dmgon && mul !== 1) out = Math.round(r * mul);
    PROVIDER._dbg.dmg = { n: (PROVIDER._dbg.dmg.n || 0) + 1, orig: r, out: out,
                          on: !!G.dmgon, kind: a4, mul: mul, eq2: eq2, eq3: eq3 };
    return out;
  }, 'int64', ['float', 'pointer', 'pointer', 'int64']));

  const send = PROVIDER.base.add(OFFSETS.func.sendDamage);
  const origSend = new NativeFunction(send, 'int64', ['pointer', 'uint8', 'pointer', 'uint16', 'float']);
  Interceptor.replace(send, new NativeCallback(function (target, kind, vec, seq, damage) {
    const selfSend = localChar();
    if (!selfSend.isNull() && ptr(target).equals(selfSend)) {
      PROVIDER._dbg.selfBlock = (PROVIDER._dbg.selfBlock || 0) + 1;
      return 0;
    }
    if (!PROVIDER.guns.friendlyFire && sameTeamAsSelf(ptr(target))) {
      blockFriendly('packet', ptr(target), kind);
      return 0;
    }
    return origSend(target, kind, vec, seq, damage);
  }, 'int64', ['pointer', 'uint8', 'pointer', 'uint16', 'float']));

  console.log('[guns] friendly-fire damage gate installed: calc + packet');
}

function setDmg(on) {
  PROVIDER._dmgOn = !!on;
  installDamageHook();
}


const _NFN = {};
function nfn(off, ret, args) {
  const key = off + '|' + ret + '|' + args.join(',');
  if (!_NFN[key]) _NFN[key] = new NativeFunction(PROVIDER.base.add(off), ret, args);
  return _NFN[key];
}
function vec3Buf(x, y, z) {
  const p = Memory.alloc(12);
  p.writeFloat(x); p.add(4).writeFloat(y); p.add(8).writeFloat(z);
  return p;
}
function selfVec3() {
  const s = liveSelf(true) || localChar();
  return vec3Buf(pRdF(s, OFFSETS.user.worldX), pRdF(s, OFFSETS.user.worldY), pRdF(s, OFFSETS.user.worldZ));
}
function gameScene() {
  try { return nfn(OFFSETS.func.getGameScene, 'pointer', [])(); } catch (e) { return ptr(0); }
}
function leaveFlag() {
  try { return !!nfn(OFFSETS.func.getLeaveFlag, 'int64', [])(); } catch (e) { return false; }
}
function matchActive() {
  
  
  const now = Date.now();
  if (PROVIDER._endedAt && now - PROVIDER._endedAt < 8000) return false;
  
  if (PROVIDER._matchSince && now - PROVIDER._matchSince < 900) return false;
  
  
  if (!PROVIDER.userKeys || !PROVIDER.userKeys.length) return false;
  return now - (PROVIDER.lastSeen || 0) < 5000;
}
function userSeq(u) {
  if (!u || u.isNull()) return 0;
  try { return (u.readU32() >>> 0); } catch (e) { return 0; }
}
function userOrder(u) {
  if (!u || u.isNull()) return 0;
  // IDA 0x10000451C: GetUserByOrder compares UserInfor+200 (0xC8).
  try { return (u.add(OFFSETS.user.order).readU8() & 0xff); } catch (e) { return 0; }
}
function aliveOthers() {
  const self = liveSelf(true);
  if (!self) return [];
  const list = [];
  for (const k of PROVIDER.userKeys) {
    const u = PROVIDER.users[k];
    if (!u || u.equals(self) || !userReadable(u, true) || !trackedUser(u)) continue;
    list.push(u);
  }
  return list;
}
function packetTargetUser() {
  const T = PROVIDER.packetTarget || { mode: 'self', seq: 0 };
  const self = liveSelf(true);
  if (!self) return ptr(0);
  const list = aliveOthers();
  if (T.mode === 'lock') {
    const locked = PROVIDER._lockPtr;
    if (locked && !locked.isNull() && !locked.equals(self)) {
      for (const u of list) if (u.equals(locked)) return u;
    }
    return self;
  }
  if (T.mode === 'near') {
    const sx = pRdF(self, OFFSETS.user.worldX), sy = pRdF(self, OFFSETS.user.worldY), sz = pRdF(self, OFFSETS.user.worldZ);
    let best = null, bestD = Infinity, bestEnemy = null, bestEnemyD = Infinity;
    for (const u of list) {
      const d = Math.hypot(pRdF(u, OFFSETS.user.worldX) - sx,
                           pRdF(u, OFFSETS.user.worldY) - sy,
                           pRdF(u, OFFSETS.user.worldZ) - sz);
      if (d < bestD) { bestD = d; best = u; }
      if (enemyOf(u) && d < bestEnemyD) { bestEnemyD = d; bestEnemy = u; }
    }
    return bestEnemy || best || self;
  }
  if (T.mode === 'seq') {
    const want = (T.seq | 0) >>> 0;
    for (const u of list) if (userSeq(u) === want) return u;
    return self;
  }
  return self;
}
function targetVec3(u) {
  return vec3Buf(pRdF(u, OFFSETS.user.worldX), pRdF(u, OFFSETS.user.worldY), pRdF(u, OFFSETS.user.worldZ));
}
function knockDirBuf(u) {
  const s = liveSelf(true) || localChar();
  return vec3Buf(pRdF(u, OFFSETS.user.worldX) - pRdF(s, OFFSETS.user.worldX),
                 pRdF(u, OFFSETS.user.worldY) - pRdF(s, OFFSETS.user.worldY),
                 pRdF(u, OFFSETS.user.worldZ) - pRdF(s, OFFSETS.user.worldZ));
}
function packetLog(name, ok) {
  PROVIDER._dbg.kit = name + (ok === false ? ':fail' : ':ok') + ' target=' +
    ((PROVIDER.packetTarget && PROVIDER.packetTarget.mode) || 'self');
  try { console.log('[kit] ' + name + ' ' + (ok === false ? 'fail' : 'ok')); } catch (e) {}
}
const TARGETABLE_PACKETS = [
  'throwgrenade', 'totembuff', 'totemclear', 'electric', 'khaos',
  'octobber', 'explosion', 'bottlefire', 'knockback',
  'inviteuser', 'followtown', 'inviteteam', 'healsnail', 'hitsnail',
  'hitdevil', 'totemspawn', 'spamkit'
];


const MATCH_SAFE_PACKETS = [
  'joinmatch', 'matchready', 'leavematch', 'exitgame',
  'adsreward', 'classreward', 'bonuscostume', 'passtier',
  'customtown', 'falltown', 'inviteuser', 'followtown', 'inviteteam',
  'clearlock', 'locktarget',
  'jump', 'syncmove', 'syncjump', 'instantrespawn', 'callthrow',
  'clancreate', 'rawfloat', 'rawstring', 'kickall', 'claimall', 'unlockall'
];
function packetTargets() {
  const T = PROVIDER.packetTarget || { mode: 'self', seq: 0 };
  if (T.mode === 'all') return aliveOthers();
  const u = packetTargetUser();
  return u && !u.isNull() ? [u] : [];
}
function packetCooldown(key, ms) {
  const now = Date.now();
  if (now - (PROVIDER._packetCd[key] || 0) < ms) return false;
  PROVIDER._packetCd[key] = now;
  return true;
}
function currentClassId() {
  try {
    const cid = PROVIDER.base.add(0x54867A0 + 0x39F).readU8();
    if (cid >= 1 && cid <= 30) { console.log('unlock class from game=' + cid); return cid; }
  } catch (e) {}
  return 1;
}

function joinMatchAfterUnlock() {
  let charNum = 1;
  try { charNum = localChar().add(0xB5).readU8() || 1; } catch (e) {}
  if (charNum < 1 || charNum > 30) charNum = 1;
  const sendJoin = function () {
    try {
      nfn(OFFSETS.func.joinMatch, 'int64', ['uint8', 'uint8', 'int', 'uint8'])(charNum, 0, 0, 0);
      console.log('unlock joinmatch sent char=' + charNum);
    } catch (e) {
      console.log('unlock joinmatch err ' + e);
    }
  };
  try {
    if (typeof ObjC !== 'undefined' && ObjC.available) ObjC.schedule(ObjC.mainQueue, sendJoin);
    else sendJoin();
  } catch (e) {
    console.log('unlock joinmatch schedule err ' + e);
  }
}

function setInfiniteJump(on) {
  PROVIDER.guns.infiniteJump = !!on;
  const nop = 0xD503201F;
  const patches = [
    { off: 0xA4C87C + 0x1C, original: 0x370002E0, enabled: nop },
    { off: 0xA4CCC0 + 0x18, original: 0x37000740, enabled: nop },
    { off: 0xA4C87C + 0x3C, original: 0x91068280, enabled: 0x9106A280 },
    { off: 0xA4CCC0 + 0xA4, original: 0x91068260, enabled: 0x9106A260 },
    { off: 0x66BC48, original: 0x360000C0, enabled: 0x14000006 },
    { off: 0x66BC64, original: 0x340000E0, enabled: 0x14000007 },
    { off: 0x66BC94, original: 0x34000068, enabled: 0x14000003 },
    { off: 0x66BCA8, original: 0x340000E0, enabled: 0x14000007 },
    { off: 0x66BCD0, original: 0x3707FBE0, enabled: nop },
    { off: 0x66BCE0, original: 0x54FFFB61, enabled: nop },
    { off: 0x66BCEC, original: 0x54FFFB01, enabled: nop },
    { off: 0x66BCF8, original: 0x54FFFAA1, enabled: nop },
    { off: 0x66BD00, original: 0x34FFFA60, enabled: nop },
    { off: 0x66BE04, original: 0x37000080, enabled: nop },
  ];
  patches.forEach(function (p) {
    try {
      const addr = PROVIDER.base.add(p.off);
      const cur = addr.readU32();
      if (on && cur === p.enabled) return;
      if (!on && cur !== p.enabled) return;
      Memory.protect(addr, 4, 'rwx');
      addr.writeU32(on ? p.enabled : p.original);
      Memory.protect(addr, 4, 'r-x');
    } catch (e) {
      console.log('[cheat] infinite jump patch err off=' + p.off.toString(16) + ' ' + e);
    }
  });
  console.log('[cheat] infinite jump ' + (on ? 'on' : 'off'));
}

function startUnlockAll(classId) {
  if (PROVIDER.unlockAt) return true;
  const cid = currentClassId();
  const fn = nfn(OFFSETS.func.bonusCostume, 'int', ['uint8', 'int']);
  PROVIDER.unlockClass = cid;
  PROVIDER.unlockAt = 2;
  PROVIDER.unlockDone = 0;
  PROVIDER.unlockTotal = 6999;
  function batch() {
    if (!PROVIDER.unlockAt || PROVIDER.unlockAt > 7000) { PROVIDER.unlockAt = 0; return; }
    const last = Math.min(PROVIDER.unlockAt + 15, 7000);
    for (let i = PROVIDER.unlockAt; i <= last; i++) {
      try { fn(cid, i); PROVIDER.unlockDone++; } catch (e) {}
    }
    PROVIDER.unlockAt = last + 1;
    if (PROVIDER.unlockAt > 7000) {
      PROVIDER.unlockAt = 0;
      console.log('unlock all done ' + PROVIDER.unlockDone + '/' + PROVIDER.unlockTotal);
      return;
    }
    setTimeout(batch, 200);
  }
  setTimeout(batch, 0);
  return true;
}
function firePacket(kind, forcedTarget) {
  if (TARGETABLE_PACKETS.indexOf(kind) < 0) return firePacketOne(kind, forcedTarget);
  const targets = forcedTarget ? [forcedTarget] : packetTargets();
  if (!targets.length) { packetLog(kind, false); return false; }
  let ok = true;
  for (let i = 0; i < targets.length; i++) {
    try { if (firePacketOne(kind, targets[i]) === false) ok = false; }
    catch (e) { ok = false; }
  }
  packetLog(kind, ok);
  return ok;
}
function firePacketOne(kind, t) {
  const G = PROVIDER.guns;
  const rawSelf = localChar();
  const self = rawSelf && !rawSelf.isNull() && userReadable(rawSelf, null) ? rawSelf : ptr(0);
  if (MATCH_SAFE_PACKETS.indexOf(kind) < 0 && !matchActive()) {
    PROVIDER._dbg.packetSkip = (PROVIDER._dbg.packetSkip || 0) + 1;
    packetLog(kind, false);
    return false;
  }
  if (!t || t.isNull()) t = packetTargetUser();
  if (self.isNull() && kind !== 'matchready' && kind !== 'joinmatch' &&
      kind !== 'customtown' && kind !== 'falltown') return false;
  const F = OFFSETS.func;
  try {
    switch (kind) {
      case 'kickslot':       nfn(F.fMatchKickUserSlot, 'int64', ['uint8'])(G.kickSlot & 0xff); break;
      case 'kickall': {
        if (!packetCooldown('kickall', 900)) return true;
        for (let i = 0; i < 16; i++) {
          try { nfn(F.fMatchKickUserSlot, 'int64', ['uint8'])(i); } catch (e) {}
        }
        break;
      }
      case 'joinmatch': {
        let charNum = 1;
        try { charNum = localChar().add(0xB5).readU8() || 1; } catch (e) {}
        if (charNum < 1 || charNum > 30) charNum = 1;
        nfn(F.joinMatch, 'int64', ['uint8', 'uint8', 'int', 'uint8'])(charNum, 0, 0, 0); break;
      }
      case 'matchready':     nfn(F.fMatchStart, 'int64', [])(); break;
      case 'leavematch':     nfn(F.leaveMatch, 'int64', ['uint8'])(1); break;
      case 'exitgame': {
        const sc = gameScene(); if (sc.isNull()) return false;
        nfn(F.exitGame, 'void', ['pointer'])(sc); break;
      }
      case 'throwgrenade': {
        const sc = gameScene(); if (sc.isNull()) return false;
        nfn(F.throw, 'void', ['pointer', 'pointer'])(sc, t); break;
      }
      case 'totembuff': {
        const list = Memory.alloc(24);
        list.add(8).writePointer(list);
        list.add(16).writeFloat(Date.now() % 100000);
        // IDA 0x10104031C: caller passes caster user seq by value.
        nfn(F.buffSkillMagoTotem, 'int64', ['int32', 'pointer'])(userSeq(t), list); break;
      }
      case 'totemclear': {
        // IDA 0x10104073C: (local seq, target seq).
        nfn(F.deBuffSkillMagoTotem, 'int64', ['int32', 'int32'])(userSeq(self), userSeq(t)); break;
      }
      case 'electric': {
        // IDA 0x1004061CC: (target UserInfor*, attacker seq, target seq).
        nfn(F.buffHitElectric, 'int64', ['pointer', 'int32', 'int32'])(t, userSeq(self), userSeq(t)); break;
      }
      case 'khaos': {
        // IDA 0x1006B1028: writer reads the first dword of both UserInfor pointers.
        nfn(F.buffOnKhaos, 'int64', ['pointer', 'pointer'])(self, t); break;
      }
      case 'octobber': {
        nfn(F.buffOnOctobber, 'int64', ['pointer', 'pointer'])(self, t); break;
      }
      case 'explosion': {
        // IDA 0x100A4EBBC writes a1->seq twice around the 101/order payload.
        
        nfn(F.aiDamageExplosion, 'int64', ['pointer', 'uint8', 'pointer'])(t, userOrder(t), targetVec3(t)); break;
      }
      case 'bottlefire': {
        let ok = 0;
        const f = nfn(F.milkBottle, 'void', ['pointer', 'uint8']);
        for (let s = 0; s < 4; s++) { try { f(t, s); ok++; } catch (e) {} }
        PROVIDER._dbg.botFire = ok; packetLog('bottlefire', ok > 0); return ok > 0;
      }
      case 'knockback': {
        // IDA 0x1006B1608: (target seq, target - shooter, force).
        nfn(F.sendKnockBack, 'void', ['int32', 'pointer', 'float'])(userSeq(t), knockDirBuf(t), G.knockforce); break;
      }
      case 'jump': {
        nfn(F.jump, 'int64', ['pointer', 'pointer'])(self, targetVec3(self)); break;
      }
      case 'syncmove': {
        nfn(F.movePacket, 'int64', ['pointer'])(self); break;
      }
      case 'syncjump': {
        nfn(F.moveDuringJump, 'int64', ['pointer'])(self); break;
      }
      case 'instantrespawn': {
        nfn(F.respawnPacket, 'int64', [])(); break;
      }
      case 'callthrow': {
        const sc = gameScene(); if (sc.isNull()) return false;
        nfn(F.callThrow, 'int64', ['pointer', 'int32', 'int32', 'int32'])(sc, 0, 0, 0); break;
      }
      case 'clancreate': {
        nfn(F.clanCreate, 'int64', ['int32', 'int32', 'uint8', 'uint8'])
          (userSeq(self), 1, 1, 1); break;
      }
      case 'rawfloat': {
        if (!packetCooldown('rawfloat', 600)) return true;
        const b = Memory.alloc(12);
        b.writeFloat(PROVIDER.packetTarget && PROVIDER.packetTarget.seq ? PROVIDER.packetTarget.seq : 1, 0);
        b.writeFloat(targetVec3(t).readFloat(0), 4);
        b.writeFloat(targetVec3(t).readFloat(4), 8);
        nfn(F.addPacketData, 'float', ['pointer'])(b);
        nfn(F.sendPacket, 'int64', [])();
        break;
      }
      case 'claimall': {
        nfn(F.adsReward, 'int64', ['uint8'])(4);
        nfn(F.adsReward, 'int64', ['uint8'])(5);
        const s = Memory.alloc(24);
        nfn(F.classPackageReward, 'int64', ['uint8', 'uint8', 'pointer', 'uint8', 'uint16', 'uint8', 'uint8'])
          (1, 1, s, 1, 0, 1, 1);
        nfn(F.bonusCostume, 'int', ['uint8', 'int'])(1, 2);
        nfn(F.sendPurchasePassTier, 'int64', ['pointer', 'uint8'])(self, 1);
        break;
      }
      case 'spamkit': {
        if (!packetCooldown('spamkit', 1200)) return true;
        const chain = ['throwgrenade', 'totembuff', 'electric', 'khaos', 'octobber', 'bottlefire', 'knockback'];
        for (let i = 0; i < chain.length; i++) {
          try { firePacketOne(chain[i], t); } catch (e) {}
        }
        break;
      }
      case 'rawstring': {
        if (!packetCooldown('rawstring', 600)) return true;
        const name = 'tinysweet';
        const b = Memory.alloc(16);
        b.writeUtf8String(name);
        nfn(F.addPacketString, 'int64', ['pointer', 'int32'])(b, name.length);
        nfn(F.sendPacket, 'int64', [])();
        break;
      }
      case 'inviteuser':     nfn(F.inviteUser, 'int64', ['int'])(userSeq(t)); break;
      case 'followtown':     nfn(F.friendFollowTown, 'int64', ['int'])(userSeq(t)); break;
      case 'inviteteam':     nfn(F.friendInviteMyTeam, 'int64', ['int', 'int'])(userSeq(self), userSeq(t)); break;
      case 'falltown':       nfn(F.fallTown, 'int64', [])(); break;
      case 'healsnail':      nfn(F.healSnail, 'int64', ['pointer', 'uint8', 'pointer', 'uint16', 'float'])(self, userSeq(t), targetVec3(t), 0, 1.0); break;
      case 'hitsnail':       nfn(F.hitSnail, 'int64', ['pointer', 'uint8', 'pointer', 'uint16', 'float'])(self, userSeq(t), targetVec3(t), 0, 1.0); break;
      case 'hitdevil':       nfn(F.hitAiKillDevil, 'double', ['pointer', 'uint8', 'uint8', 'uint16'])(self, userSeq(self), userSeq(t), 0); break;
      case 'totemspawn':     nfn(F.entityCreateMagoTotem, 'int64', ['pointer', 'pointer', 'pointer', 'uint8'])(self, targetVec3(t), targetVec3(t), 6); break;
      case 'adsreward': {
        // IDA sub_100A49B74 / sub_100A49B34: 06 03 <index> for 4/5.
        const ai = (PROVIDER.adIndex == null ? 4 : PROVIDER.adIndex) & 0xff;
        nfn(F.adsReward, 'int64', ['uint8'])(ai); break;
      }
      case 'classreward': {
        const s = Memory.alloc(24);
        nfn(F.classPackageReward, 'int64', ['uint8', 'uint8', 'pointer', 'uint8', 'uint16', 'uint8', 'uint8'])
          (1, 1, s, 1, 0, 1, 1); break;
      }
      case 'bonuscostume':   nfn(F.bonusCostume, 'int', ['uint8', 'int'])(PROVIDER.unlockClass, 2); break;
      case 'unlockall':      startUnlockAll(PROVIDER.unlockClass); break;
      case 'passtier':       nfn(F.sendPurchasePassTier, 'int64', ['pointer', 'uint8'])(self, 1); break;
      case 'customtown':     nfn(F.enterCustomTown, 'int64', ['pointer', 'int', 'uint8', 'int'])(self, 0, 0, 0); break;
      case 'locktarget': {
        let best = null;
        const sx = pRdF(self, OFFSETS.user.worldX), sy = pRdF(self, OFFSETS.user.worldY), sz = pRdF(self, OFFSETS.user.worldZ);
        let st = -1; try { st = self.add(OFFSETS.user.team).readU8(); } catch (e) {}
        for (const k of PROVIDER.userKeys) {
          const u = PROVIDER.users[k]; if (!u || u.equals(self)) continue;
          let tm = -1, hp = 0; try { tm = u.add(OFFSETS.user.team).readU8(); hp = u.add(OFFSETS.user.hp).readS16(); } catch (e) {}
          if (hp <= 0 || (st >= 0 && tm === st)) continue;
          const d = Math.hypot(pRdF(u, OFFSETS.user.worldX) - sx, pRdF(u, OFFSETS.user.worldY) - sy, pRdF(u, OFFSETS.user.worldZ) - sz);
          if (!best || d < best.d) best = { u: u, d: d };
        }
        if (!best) return false;
        PROVIDER._lockPtr = best.u; PROVIDER._lockT = Date.now();
        packetLog('locktarget', true); return true;
      }
      case 'clearlock':      PROVIDER._lockPtr = ptr(0); PROVIDER._lockKey = null; packetLog('clearlock', true); return true;
      default: return false;
    }
  } catch (e) { packetLog(kind, false); return false; }
  packetLog(kind, true);
  return true;
}
function lookupUser(q) {
  if (q.isNull()) return null;
  const k = q.toString();
  return PROVIDER.users[k] || null;
}
function enemyOf(u) {
  if (!u) return false;
  const self = liveSelf(true) || localChar();
  if (!self || self.isNull() || u.equals(self)) return false;
  let ut = -1, st = -1;
  try { ut = u.add(OFFSETS.user.team).readU8(); } catch (e) {}
  try { st = self.add(OFFSETS.user.team).readU8(); } catch (e) {}
  return !(st >= 0 && ut === st);
}
function tickMatchFlow() {
  if (!PROVIDER.guns.automatch) return;
  const now = Date.now();
  const leave = leaveFlag();
  PROVIDER._dbg.leaveFlag = leave;
  if (leave && !PROVIDER._leavePrev) {
    PROVIDER._endedAt = now;
    PROVIDER._dbg.respawnSkip = (PROVIDER._dbg.respawnSkip || 0) + 1;
    console.log('[cheat] match ended; combat packets disarmed');
  }
  if (!leave && PROVIDER._leavePrev) PROVIDER._endedAt = 0;
  PROVIDER._leavePrev = leave;
  if (now - (PROVIDER._matchT || 0) < 4000) return;
  PROVIDER._matchT = now;
  const idle = now - PROVIDER.lastSeen > 3500;
  if (leave || idle) firePacket('joinmatch');
}

function hookGuns() {
  const b = PROVIDER.base, G = PROVIDER.guns;
  const wrap = hookNative;
  
  // Recoil::ShakeCamera(float const&) -> đọc [X0]; khai báo đúng (pointer) nếu không đọc 0x0
  wrap(OFFSETS.func.shakeCamera, 'void', ['pointer'], function (orig, a) {
    if (G.norecoil || G.nospread) { try { b.add(OFFSETS.global.spreadBloom).writeU64(0); } catch (e) {} }
    orig(a[0]);
  });
  
  wrap(OFFSETS.func.getAimGap, 'float', [], function (orig) {
    if (G.nospread) return 0;
    return orig();
  });
  
  wrap(OFFSETS.func.getAimSpreadShooting, 'float', [], function (orig) {
    if (G.nospread) return 0;
    return orig();
  });
  wrap(OFFSETS.func.getAimSpreadMoving, 'float', [], function (orig) {
    if (G.nospread) return 0;
    return orig();
  });
  
  wrap(OFFSETS.func.getReloadSpeedRate, 'float', ['pointer'], function (orig, a) {
    if (G.fastreload) return Math.max(1, Math.min(10000, G.reloadrate || 1000));
    return orig(a[0]);
  });
  // IDA 0x100ED3264 calls 0x100373298 with the caller's X0 still live.
  // Keeping the pointer argument avoids the 0x2e access violation.
  wrap(OFFSETS.func.getHeadShotDamageRate, 'float', ['pointer'], function (orig, a) {
    if (G.dmgon && G.headshot > 0) return G.headshot;
    return orig(a[0]);
  });
  wrap(OFFSETS.func.getBodyShotDamageRate, 'float', [], function (orig) {
    if (G.dmgon && G.bodyshoton && G.bodyshot > 0) return G.bodyshot;
    return orig();
  });
  // IDA 0x10157442C: __int64 (CCharacterRef*, int skillIndex).
  wrap(OFFSETS.func.getSkillDamage, 'int64', ['pointer', 'int'], function (orig, a) {
    const r = orig(a[0], a[1]);
    if (G.skilldmgon && r > 0) return Math.round(r * G.skilldmg);
    return r;
  });
  
  wrap(OFFSETS.func.canBuyClanItem, 'int64', ['pointer'], function (orig, a) {
    if (G.freebuy) return 1;
    return orig(a[0]);
  });
  wrap(OFFSETS.func.checkAlreadyUnlockedItem, 'int64', ['pointer', 'pointer'], function (orig, a) {
    if (G.freeunlock) return 1;
    return orig(a[0], a[1]);
  });
  wrap(OFFSETS.func.isItemUnlocked, 'int64', ['pointer', 'pointer'], function (orig, a) {
    if (G.freeunlock) return 1;
    return orig(a[0], a[1]);
  });
  
  const distOk = function (attacker, target) {
    if (target.isNull() || attacker.equals(target)) return false;
    const d = Math.hypot(pRdF(target, OFFSETS.user.worldX) - pRdF(attacker, OFFSETS.user.worldX),
                         pRdF(target, OFFSETS.user.worldY) - pRdF(attacker, OFFSETS.user.worldY),
                         pRdF(target, OFFSETS.user.worldZ) - pRdF(attacker, OFFSETS.user.worldZ));
    return d <= (G.atkdist || 60);
  };
  // IDA sub_10191B520: one team predicate behind canAtk, target filters, and
  
  wrap(OFFSETS.func.isSameTeam, 'bool', ['pointer', 'pointer'], function (orig, a) {
    if (friendlySelfPair(a[0], a[1])) return 0;
    return orig(a[0], a[1]) ? 1 : 0;
  });
  wrap(OFFSETS.func.canAtk, 'int64', ['pointer', 'pointer', 'pointer', 'uint8'], function (orig, a) {
    const attacker = a[1], target = a[2];
    if (attacker.isNull() || target.isNull() || attacker.equals(target)) return 0;
    if (!G.friendlyFire && sameTeamAsSelf(target)) return 0;
    if (G.atk && distOk(attacker, target)) {
      if (!G.friendlyFire) {
        try {
          if (attacker.add(OFFSETS.user.team).readU8() === target.add(OFFSETS.user.team).readU8()) return 0;
        } catch (e) {}
      }
      return 1;
    }
    return withFriendlyTeam(attacker, target, function () {
      return orig(a[0], attacker, target, a[3]) ? 1 : 0;
    });
  });
  wrap(OFFSETS.func.canAtkWithoutVisible, 'int64', ['pointer', 'pointer', 'pointer'], function (orig, a) {
    const attacker = a[1], target = a[2];
    if (attacker.isNull() || target.isNull() || attacker.equals(target)) return 0;
    if (!G.friendlyFire && sameTeamAsSelf(target)) return 0;
    if (G.atk && distOk(attacker, target)) {
      if (!G.friendlyFire) {
        try {
          if (attacker.add(OFFSETS.user.team).readU8() === target.add(OFFSETS.user.team).readU8()) return 0;
        } catch (e) {}
      }
      return 1;
    }
    return withFriendlyTeam(attacker, target, function () {
      return orig(a[0], attacker, target) ? 1 : 0;
    });
  });
  wrap(OFFSETS.func.isRayBlockedByEntity, 'int64', ['pointer', 'int', 'pointer', 'float'], function (orig, a) {
    if (G.atk) return 0;
    return orig(a[0], a[1], a[2], a[3]);
  });
  
  setDmg(false);
  console.log('[guns] hooked');
}


function hexToBytes(text) {
  const h = ('' + text).replace(/^0x/i, '').replace(/[^0-9a-f]/gi, '');
  if (!h.length || h.length % 2) return null;
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.substr(i * 2, 2), 16);
  return out;
}

function readDiamonds() {
  if (!PROVIDER.base || PROVIDER.base.isNull()) return -1;
  try {
    const fn = new NativeFunction(PROVIDER.base.add(OFFSETS.func.currencyInfo), 'pointer', []);
    const p = fn();
    if (p.isNull()) return -1;
    return p.add(0x4830).readU32();
  } catch (e) {
    return -1;
  }
}

const RENAME_NAME_FIELD = 37;

function renameByHex(hex, modeOverride) {
  let bytes = null;
  try {
    bytes = hexToBytes(hex);
    if (!bytes) return { ok: false, err: 'bad hex' };
    if (!bytes.length) return { ok: false, err: 'empty name' };
    if (bytes.length > 0x1FF0) return { ok: false, err: 'packet limit', bytes: bytes.length };
    if (!PROVIDER.base || PROVIDER.base.isNull()) return { ok: false, err: 'no module' };

    
    
    const width = Math.max(RENAME_NAME_FIELD, bytes.length + 1);
    const buf = Memory.alloc(width);
    buf.writeByteArray(new Uint8Array(width));
    buf.writeByteArray(bytes);

    
    const before = readDiamonds();
    const mode = modeOverride == null ? 0 : (modeOverride & 0xff);
    const fn = new NativeFunction(PROVIDER.base.add(OFFSETS.func.changeNickname),
                                  'uint64', ['uint8', 'pointer', 'uint8']);
    fn(1, buf, mode);
    const after = readDiamonds();
    const result = { ok: true, bytes: bytes.length, at: Date.now(), mode: mode,
                     diamondsBefore: before, diamondsAfter: after };
    PROVIDER.renameLast = result;
    return result;
  } catch (e) {
    const stack = String((e && e.stack) || '');
    const n = bytes ? bytes.length : 0;
    PROVIDER.renameLast = { ok: false, bytes: n, at: Date.now(), err: String(e), stack: stack };
    return { ok: false, err: String(e), stack: stack };
  }
}

function hookRenamePath() {
  const b = PROVIDER.base;
  
  Interceptor.attach(b.add(OFFSETS.func.addPacketString), {
    onEnter: function (args) {
      try {
        if (this.returnAddress && this.returnAddress.equals(b.add(OFFSETS.func.renameStringRet))) {
          const s = args[0];
          if (!s.isNull()) {
            let n = 0;
            while (n < 0x1FF0 && s.add(n).readU8() !== 0) n++;
            if (n + 1 > RENAME_NAME_FIELD) args[1] = ptr(n + 1);
          }
        }
      } catch (e) {}
    }
  });

  
  Interceptor.attach(b.add(OFFSETS.func.renameUiOpen), {
    onEnter: function (args) {
      try {
        PROVIDER.renameCtx = args[0];
        PROVIDER.renameFreeFlag = args[0].add(0x734).readU8();
        PROVIDER.renameMode = args[0].add(0x738).readU8();
        args[0].add(0x734).writeU8(0);
        args[0].add(0x738).writeU8(0);
      } catch (e) {}
    }
  });

  
  Interceptor.attach(b.add(OFFSETS.func.sendPacket), {
    onEnter: function () {
      PROVIDER.pktHits++;
      if (!PROVIDER.pktTrace) return;
      try {
        const gp = b.add(0x548C960).readPointer();
        if (gp.isNull()) { PROVIDER.pktRaw = 'null-gp'; return; }
        const len = gp.add(0x20018).readU64().toNumber();
        const n = Math.min(len, 96);
        PROVIDER.pktRaw = 'gp=' + gp.toString() + ' len=' + len + ' n=' + n;
        if (n <= 0) return;
        const raw = new Uint8Array(gp.add(28).readByteArray(n));
        let s = '';
        for (let i = 0; i < raw.length; i++) s += ('0' + raw[i].toString(16)).slice(-2);
        PROVIDER.pktLog.push({ len: len, hex: s, at: Date.now() });
        if (PROVIDER.pktLog.length > 120) PROVIDER.pktLog.shift();
      } catch (e) {}
    }
  });
  console.log('[rename] unlimited packet path ready');
}

function hookSpeed() {
  if (PROVIDER._speedHooked) return;
  const addr = PROVIDER.base.add(OFFSETS.func.getMoveSpeedCalc);
  try {
    // IDA sub_1003A54F4(float* out, uint64, uint64, float) -> uint64 success.
    
    
    const orig = new NativeFunction(addr, 'uint64', ['pointer', 'pointer', 'pointer', 'float']);
    Interceptor.replace(addr, new NativeCallback(function (a1, a2, a3, a4) {
      let ok = 0;
      try { ok = orig(a1, a2, a3, a4); } catch (e) { return 0; }
      try {
        if (ok && !a1.isNull() && PROVIDER.speed.on && !a3.isNull() && isSelfChar(a3)) {
          const m = Math.max(1, Math.min(8, parseFloat(PROVIDER.speed.mult) || 1));
          const v = a1.readFloat();
          if (m !== 1 && isFinite(v) && v > 0) {
            a1.writeFloat(v * m);
            PROVIDER._dbg.speedSelf = (PROVIDER._dbg.speedSelf || 0) + 1;
          }
        }
      } catch (e) {}
      return ok;
    }, 'uint64', ['pointer', 'pointer', 'pointer', 'float']));
    PROVIDER._speedHooked = true;
    console.log('[speed] hooked getMoveSpeedCalc');
  } catch (e) {
    console.log('[speed] hook err ' + e);
  }
}

/* IDA sub_100A80910: second sprite lookup can return null and the CBZ at
 * 0x100A809C8 falls into 0x100A80A18, where X25=0 is dereferenced. Runtime
 * opcode is CBZ X0 (0xB4...), not CBZ W0. Redirect to the 0x100A80B2C exit. */
function patchNullSpriteCrash() {
  const m = actionModule();
  if (!m) return false;
  try {
    const at = m.base.add(OFFSETS.func.nullSpriteBranch);
    const orig = at.readU32();
    if (orig === 0xB4000B20 || orig === 0x34000B20) return true;
    const expected64 = 0xB40001E0;
    const expected32 = 0x340001E0;
    let replacement = 0;
    if (orig === expected64) replacement = 0xB4000B20;
    else if (orig === expected32) replacement = 0x34000B20;
    else {
      console.log('[cheat] null sprite branch unexpected 0x' + orig.toString(16));
      return false;
    }
    PROVIDER._dbg.spritePatch = (PROVIDER._dbg.spritePatch || 0) + 1;
    Memory.patchCode(at, 4, function (code) { code.writeU32(replacement); });
    console.log('[cheat] null sprite branch patched');
    return true;
  } catch (e) { console.log('[cheat] null sprite patch err ' + e); return false; }
}
patchNullSpriteCrash();

/* IDA packet dispatcher sub_1005F510C, case 217:
 * 0x1005F83F0 compares the victim slot byte with the local slot byte.
 * The following B.NE leaves the kick branch; matching falls into GameEnd,
 * match-state teardown and the forced exit. Make that branch unconditional
 * so a slot-kick aimed at us is consumed without evicting the local player.
 * 0x5400A081 = B.NE +0x504, 0x1400A080 = B +0x504 (same destination). */
function patchAntiKickSlot() {
  const m = actionModule();
  if (!m) return false;
  try {
    const at = m.base.add(OFFSETS.func.antiKickBranch);
    const orig = at.readU32();
    if (orig === 0x1400A080) return true;
    if (orig !== 0x5400A081) {
      console.log('[cheat] anti kick branch unexpected 0x' + orig.toString(16));
      return false;
    }
    Memory.patchCode(at, 4, function (code) { code.writeU32(0x1400A080); });
    PROVIDER._dbg.antiKickPatch = (PROVIDER._dbg.antiKickPatch || 0) + 1;
    console.log('[cheat] anti kick slot armed');
    return true;
  } catch (e) { console.log('[cheat] anti kick patch err ' + e); return false; }
}
patchAntiKickSlot();

/* IDA sub_100C83AFC: scene cleanup walks a container of sprites. A dead
 * sprite can keep a corrupt vtable pointer, so the BLR through vtable+0x2D8
 * faults while tearing the scene down. Redirect the CBZ guard to the cleanup
 * tail and let sub_100005720 release the container entry without touching
 * the poisoned sprite object. */
function patchSpriteCleanupGuard() {
  const m = actionModule();
  if (!m) return false;
  try {
    const at = m.base.add(OFFSETS.func.spriteCleanupBranch);
    const orig = at.readU32();
    if (orig === 0x1400001A) return true;
    if (orig !== 0xB4000355) {
      console.log('[cheat] sprite cleanup branch unexpected 0x' + orig.toString(16));
      return false;
    }
    Memory.patchCode(at, 4, function (code) { code.writeU32(0x1400001A); });
    PROVIDER._dbg.spriteCleanupPatch = (PROVIDER._dbg.spriteCleanupPatch || 0) + 1;
    console.log('[cheat] sprite cleanup guard armed');
    return true;
  } catch (e) { console.log('[cheat] sprite cleanup guard err ' + e); return false; }
}
patchSpriteCleanupGuard();

function startEspProvider() {
  const m = Process.enumerateModules().find(x => x.name === 'MilkChoco');
  PROVIDER.base = m.base;
  tryInstallActionHook();
  PROVIDER.camAp = m.base.add(OFFSETS.vtable.Camera);
  try { PROVIDER.self = m.base.add(OFFSETS.global.selfPtr).readPointer(); } catch (e) {}
  try { hookGuns(); } catch (e) { console.log('[guns] init err ' + e); }
  try { hookRenamePath(); } catch (e) { console.log('[rename] init err ' + e); }
  try { hookSpeed(); } catch (e) { console.log('[speed] init err ' + e); }

  Interceptor.attach(m.base.add(OFFSETS.func.onUserAdd), {
    onEnter: function (args) {
      const a2 = args[1];
      if (!a2.isNull()) {
        const k = a2.toString();
        if (!PROVIDER.users[k]) {
          if (!PROVIDER.userKeys.length) {
            PROVIDER._matchSince = Date.now();
            PROVIDER._endedAt = 0;
            PROVIDER._leavePrev = false;
          }
          PROVIDER.userKeys.push(k);
        }
        PROVIDER.users[k] = a2;
        PROVIDER.seen[k] = Date.now();
        PROVIDER.lastSeen = Date.now();
      }
    }
  });

  
  
  try {
    hookNative(OFFSETS.func.isSameTeamPred, 'bool', ['pointer', 'pointer'], function (orig, a) {
      try {
        const cap0 = a[0].add(8).readPointer();
        const user = a[1];
        if (!cap0.isNull() && !user.isNull()) {
          const cap12 = cap0.add(12).readU32();
          const u0 = user.readU32();
          const key = cap0.toString() + '|' + user.toString();
          const now = Date.now();
          if (PROVIDER._tlKey !== key || now - PROVIDER._tlT >= 2000) {
            PROVIDER._tlKey = key; PROVIDER._tlT = now;
            let cls = '';
            try { cls = providerClassify(cap0, providerVtables()); } catch (e) {}
            PROVIDER.teamLog.push('cap=' + cap0 + ' ' + cls + ' cap12=' + cap12 + ' user=' + user + ' u0=' + u0 + ' eq=' + (cap12 === u0));
            if (PROVIDER.teamLog.length > 400) PROVIDER.teamLog.shift();
          }
        }
      } catch (e) {}
      const r = !!orig(a[0], a[1]);
      if (!PROVIDER.guns.friendlyFire || a[1].isNull() || isSelfChar(a[1])) return r ? 1 : 0;
      
      
      if (!r) { try { if (!a[0].isNull()) a[0].add(24).writeU8(0); } catch (e) {} }
      return 1;
    });
    setInterval(function () {
      if (PROVIDER.teamLog.length > 64) PROVIDER.teamLog.splice(0, PROVIDER.teamLog.length - 64);
    }, 2000);
  } catch (e) { console.log('[esp-prov] isSameTeam hook err ' + e); }

  ObjC.schedule(ObjC.mainQueue, function () {
    try {
      const b = ObjC.classes.UIScreen.mainScreen().bounds();
      providerSetViewport(b[0][0], b[0][1], b[1][0], b[1][1], PROVIDER.DW, PROVIDER.DH);
      console.log('[esp-prov] screen ' + PROVIDER.SW + 'x' + PROVIDER.SH);
      fullscreenApply(PROVIDER.fs.mode);
    } catch (e) { console.log('[esp-prov] screen err ' + e); }
    PROVIDER.ready = true;
    
    
    setInterval(aimTick, 30);
    setInterval(updateFovCircle, 50);
    setInterval(tickPlayerSize, 100);
    setInterval(tickRespawn, 400);
    setInterval(tickBlackhole, 120);
    setInterval(tickMilkFlash, 50);
    setInterval(tickEnemyFade, 120);
    setInterval(tickMatchFlow, 1000);
    
    setInterval(function () {
      try {
        let team = -1;
        const stSelf = liveSelf(true) || localChar();
        try { if (stSelf && !stSelf.isNull()) team = stSelf.add(OFFSETS.user.team).readU8(); } catch (e) {}
        send({
          t: 'state', running: true,
          inMatch: (Date.now() - PROVIDER.lastSeen) < 2000,
          users: Object.keys(PROVIDER.users).length,
          enemies: (ESP.players || []).length,
          cam: !!PROVIDER.cam,
          camPtr: PROVIDER.cam ? PROVIDER.cam.toString() : '0x0',
          vp: PROVIDER.vp.w + 'x' + PROVIDER.vp.h + '@' + PROVIDER.vp.x + ',' + PROVIDER.vp.y,
          fullscreen: PROVIDER.fs.mode,
          fullscreenPolicy: PROVIDER.fs.policy,
          fullscreenDesign: PROVIDER.fs.designW + 'x' + PROVIDER.DH,
          fullscreenApplied: PROVIDER.fs.applied,
          fullscreenLast: PROVIDER.fs.last,
          fullscreenBoot: PROVIDER.fs.bootHits,
          fullscreenBootLast: PROVIDER.fs.bootLast,
          fullscreenHooks: PROVIDER.fs.bootHook + '/' + PROVIDER.fs.layoutHook,
          zoom: PROVIDER._dbg.zoom,
          kit: PROVIDER._dbg.kit,
          unlock: { class: PROVIDER.unlockClass, at: PROVIDER.unlockAt, done: PROVIDER.unlockDone, total: PROVIDER.unlockTotal },
          leaveFlag: !!PROVIDER._dbg.leaveFlag,
          ended: !!PROVIDER._endedAt,
          packetSkip: PROVIDER._dbg.packetSkip || 0,
          respawnSkip: PROVIDER._dbg.respawnSkip || 0,
          respawnArm: PROVIDER._dbg.respawnArm || 0,
          respawnCall: PROVIDER._dbg.respawnCall || 0,
          respawnStale: PROVIDER._dbg.respawnStale || 0,
          respawnCoord: PROVIDER._dbg.respawnCoord || 0,
          respawnErr: PROVIDER._dbg.respawnErr || 0,
          tpReject: PROVIDER._dbg.tpReject || 0,
          tpStale: PROVIDER._dbg.tpStale || 0,
          tpCoord: PROVIDER._dbg.tpCoord || 0,
          tpLast: PROVIDER._dbg.tpLast || '-',
          respawnLast: PROVIDER._dbg.respawnLast || '-',
          actionRepair: PROVIDER._dbg.actionRepair || 0,
          actionLast: PROVIDER._dbg.actionLast || '-',
          actionFault: PROVIDER._dbg.actionFault || 0,
          actionFaultLast: PROVIDER._dbg.actionFaultLast || '-',
          spritePatch: PROVIDER._dbg.spritePatch || 0,
          spriteCleanupPatch: PROVIDER._dbg.spriteCleanupPatch || 0,
          antiKickPatch: PROVIDER._dbg.antiKickPatch || 0,
          matchHooks: PROVIDER._dbg.matchHooks || 0,
          team: team,
          mode: (function () { try { return PROVIDER.base.add(OFFSETS.global.mode).readU8(); } catch (e) { return -1; } })(),
          modeName: modeName()
        });
      } catch (e) {}
    }, 400);
    console.log('[esp-prov] started');
  });
}



function providerVtables() {
  const b = PROVIDER.base;
  return {
    GameScene: b.add(OFFSETS.vtable.GameScene), FrameworkScene: b.add(OFFSETS.vtable.FrameworkScene), Node: b.add(OFFSETS.vtable.Node),
    Camera: b.add(OFFSETS.vtable.Camera), Director: b.add(OFFSETS.vtable.Director), Scene: b.add(OFFSETS.vtable.Scene),
    Sprite: b.add(OFFSETS.vtable.Sprite), Sprite3D: b.add(OFFSETS.vtable.Sprite3D), EntityObject: b.add(OFFSETS.vtable.EntityObject),
  };
}
function providerClassify(q, vts) {
  let vp = ptr(0);
  try { vp = q.readPointer(); } catch (e) { return 'unreadable'; }
  for (const k of Object.keys(vts)) if (vp.equals(vts[k])) return 'vt:' + k;
  for (const m of Process.enumerateModules()) if (vp.compare(m.base) >= 0 && vp.compare(m.base.add(m.size)) < 0) return 'mod:' + m.name;
  return '';
}
function providerDumpPtrs() {
  const vts = providerVtables();
  let out = 'base=' + PROVIDER.base + '\n';
  const keys = Object.keys(PROVIDER.users).slice(0, 12);
  for (const k of keys) {
    const u = PROVIDER.users[k];
    out += '\n=== USER ' + k + '\n';
    for (let o = 0; o <= 0x1000; o += 8) {
      const q = pRdQ(u, o);
      if (q.isNull() || q.compare(ptr('0x100000000')) < 0) continue;
      const cls = providerClassify(q, vts);
      out += '+0x' + o.toString(16) + ' -> ' + q + ' ' + cls + '\n';
      if (cls) {
        for (let j = 0; j <= 0x90; j += 4) {
          out += '   +0x' + j.toString(16) + ' u=' + pRdU(q, j) + ' f=' + pRdF(q, j).toFixed(3) + '\n';
        }
      }
    }
  }
  providerWrite(out, '/ptrs.txt');
}
function providerDumpFields() {
  const lines = [];
  let n = 0;
  const iv = setInterval(function () {
    const keys = Object.keys(PROVIDER.users).slice(0, 12);
    lines.push('SNAP ' + keys.length + ' self=' + PROVIDER.self);
    for (const k of keys) {
      let vals = '';
      const u = PROVIDER.users[k];
      for (let o = 0; o <= 0x1000; o += 4) vals += ',' + pRdU(u, o);
      lines.push(k + vals);
    }
    if (++n >= 6) { clearInterval(iv); providerWrite(lines.join('\n'), '/fields3.txt'); }
  }, 700);
}
function pRdQ(p, o) { try { return p.add(o).readQword(); } catch (e) { return ptr(0); } }
function pRdU(p, o) { try { return p.add(o).readU32(); } catch (e) { return 0; } }
function providerWrite(text, name) {
  try {
    const s = ObjC.classes.NSString.stringWithString_(text);
    s.writeToFile_atomically_encoding_error_(PROVIDER.DOC + name, true, 4, NULL);
    console.log('[esp-prov] wrote ' + name + ' len=' + text.length);
  } catch (e) { console.log('[esp-prov] write err ' + e); }
}


function dbgClassScan() {
  try {
    const api = ObjC.api, numBuf = Memory.alloc(4);
    const n = api.objc_getClassList(NULL, 0);
    const mem = Memory.alloc(n * Process.pointerSize);
    api.objc_getClassList(mem, n);
    const bad = [];
    for (let i = 0; i < n; i++) {
      const cls = mem.add(i * Process.pointerSize).readPointer();
      if (cls.isNull()) continue;
      let name = '?';
      try { name = api.class_getName(cls).readCString() || '?'; } catch (e) {}
      let list = NULL;
      try { list = api.class_copyMethodList(cls, numBuf); } catch (e) { continue; }
      if (list.isNull()) continue;
      const cnt = numBuf.readUInt();
      try {
        for (let j = 0; j < cnt; j++) {
          const m = list.add(j * Process.pointerSize).readPointer();
          if (m.isNull()) { bad.push(name + ' [null method]'); break; }
          const sel = api.method_getName(m);
          if (sel.isNull()) { bad.push(name + ' [null selector]'); break; }
          const sn = api.sel_getName(sel);
          if (sn.isNull()) { bad.push(name + ' [null selname]'); break; }
        }
      } catch (e) { bad.push(name + ' [scan err]'); }
      try { api.free(list); } catch (e) {}
    }
    return { n: n, bad: bad.slice(0, 80) };
  } catch (e) { return { err: String(e) }; }
}


const MODE_NAMES = { 0:'Assault', 1:'Deathmatch', 2:'Escort', 3:'Capture', 4:'Kill Devil',
  5:'Free For All', 6:'Battle Royale', 7:'Friendship', 9:'Ice Bang', 10:'Battle Royale',
  11:'Escort Night', 12:'Single', 13:'Village', 15:'Bomb', 16:'Museum Assault', 17:'Escort Distance' };

function modeName() {
  try {
    const m = PROVIDER.base.add(OFFSETS.global.mode).readU8();
    return (m in MODE_NAMES) ? MODE_NAMES[m] : ('Mode ' + m);
  } catch (e) { return null; }
}


function rdStdStr(p) {
  try {
    const b0 = p.readU8();
    if ((b0 & 0x80) === 0 && b0 > 0 && b0 < 24) {
      const s = p.add(1).readUtf8String(b0);
      if (s && /^[\x20-\x7e]+$/.test(s)) return s;
    }
    const sz = p.add(8).readU64();
    if (sz > 0 && sz < 8192) {
      const dp = p.add(16).readPointer();
      if (!dp.isNull()) { const s = dp.readUtf8String(Number(sz)); if (s) return s; }
    }
  } catch (e) {}
  try { const s = p.readCString(); if (s) return s; } catch (e) {}
  return null;
}



function dbgSelf() {
  try {
    const s = liveSelf(true) || localChar();
    if (!s || s.isNull()) return null;
    return {
      x: pRdF(s, OFFSETS.user.worldX), y: pRdF(s, OFFSETS.user.worldY), z: pRdF(s, OFFSETS.user.worldZ),
      hp: s.add(OFFSETS.user.hp).readS16(), team: s.add(OFFSETS.user.team).readU8()
    };
  } catch (e) { return null; }
}
function dbgPlayers() {
  const out = [];
  try {
    const self = liveSelf(true) || localChar();
    if (!self || self.isNull()) return out;
    const sx = pRdF(self, OFFSETS.user.worldX), sy = pRdF(self, OFFSETS.user.worldY), sz = pRdF(self, OFFSETS.user.worldZ);
    const keys = Object.keys(PROVIDER.users);
    for (let i = 0; i < keys.length && out.length < 24; i++) {
      const u = PROVIDER.users[keys[i]];
      if (u.equals(self)) continue;
      const x = pRdF(u, OFFSETS.user.worldX), y = pRdF(u, OFFSETS.user.worldY), z = pRdF(u, OFFSETS.user.worldZ);
      let hp = 0; try { hp = u.add(OFFSETS.user.hp).readS16(); } catch (e) {}
      let team = -1; try { team = u.add(OFFSETS.user.team).readU8(); } catch (e) {}
      let nm = ''; try { nm = rdStdStr(u.add(OFFSETS.user.name2)) || ''; } catch (e) {}
      const dx = x - sx, dy = y - sy, dz = z - sz;
      out.push({ name: nm, x: x, y: y, z: z, hp: hp, team: team,
                 dist: Math.sqrt(dx * dx + dy * dy + dz * dz) });
    }
  } catch (e) {}
  return out;
}

function nameDump() {
  const b = PROVIDER.base;
  const out = { users: [] };
  const offs = [0x90, 0xFC5, 0x51F, 0x100, 0x134, 0x104];
  for (const k of Object.keys(PROVIDER.users)) {
    const u = PROVIDER.users[k];
    const rec = { k: k };
    for (const o of offs) {
      const key = 'x' + o.toString(16);
      try { rec[key] = u.add(o).readUtf8String(32); } catch (e) { rec[key] = 'err'; }
      try {
        const sp = u.add(o).readPointer();
        if (!sp.isNull()) rec[key + 'p'] = sp.readCString();
      } catch (e) {}
      try { const s = rdStdStr(u.add(o)); if (s) rec[key + 's'] = s; } catch (e) {}
    }
    out.users.push(rec);
    if (out.users.length >= 4) break;
  }
  try { out.localGlobal = b.add(0x54867A0 + 0x51F).readUtf8String(32); } catch (e) { out.localGlobal = 'err'; }
  return out;
}


try {
  rpc.exports = {
    classscan: function () { try { return dbgClassScan(); } catch (e) { return { err: String(e) }; } },
    cmd: function (s) { try { applyCmd(String(s)); } catch (e) {} },
    fullscreen: function (mode) {
      try {
        const m = fullscreenApply(String(mode || PROVIDER.fs.mode));
        return { ok: true, mode: m, policy: PROVIDER.fs.policy, last: PROVIDER.fs.last };
      } catch (e) { return { ok: false, err: String(e) }; }
    },
    namedump: function () { try { return nameDump(); } catch (e) { return { err: String(e) }; } },
    milkfire: function () { try { return { ok: fireMilkNow(), slots: _mf.count }; } catch (e) { return { err: String(e) }; } },
    packet: function (k) { try { return { ok: !!firePacket(String(k)), kit: PROVIDER._dbg.kit }; } catch (e) { return { err: String(e) }; } },
    freerename: function (hex) { try { return renameByHex(String(hex)); } catch (e) { return { err: String(e) }; } },
    currency: function () { return { diamonds: readDiamonds() }; },
    wallet: function () {
      try {
        const p = new NativeFunction(PROVIDER.base.add(OFFSETS.func.currencyInfo), 'pointer', [])();
        const out = {};
        if (!p.isNull()) for (let o = 0x4800; o <= 0x4860; o += 4) {
          try { out['0x' + o.toString(16)] = p.add(o).readU32(); } catch (e) {}
        }
        return out;
      } catch (e) { return { err: String(e) }; }
    },
    rewardscan: function (payload) {
      try {
        const b = PROVIDER.base;
        const table = b.add(0x5485BF8);
        const countFn = new NativeFunction(b.add(0x16DAAE4), 'int32', ['pointer']);
        const getMain = new NativeFunction(b.add(0x16DAC34), 'pointer', ['pointer', 'int32']);
        const getCat = new NativeFunction(b.add(0x16DB6DC), 'pointer', ['pointer', 'uint32', 'int32']);
        const mode = parseInt(String(payload || 'all'), 10);
        const out = [];
        function add(rec, src, cat, i) {
          if (rec.isNull()) return;
          let n4 = '', n8 = '', n36 = '';
          try { n4 = rec.add(4).readCString() || ''; } catch (e) {}
          try { n8 = rec.add(8).readCString() || ''; } catch (e) {}
          try { n36 = rec.add(36).readCString() || ''; } catch (e) {}
          const id = rec.add(32).readU32();
          const a = rec.add(46).readU32();
          const d = rec.add(50).readU32();
          out.push({ src: src, cat: cat, i: i, id: id, n4: n4, n8: n8, n36: n36, fields: [a, d] });
        }
        const n = Math.min(256, countFn(table));
        if (mode !== 1) for (let i = 0; i < n; i++) add(getMain(table, i), 'main', 0, i);
        if (mode !== 0) {
          for (let c = 0; c < 8; c++) {
            for (let i = 0; i < 128; i++) {
              const rec = getCat(table, c, i);
              if (rec.isNull()) break;
              add(rec, 'cat', c, i);
            }
          }
        }
        return { count: out.length, mainCount: n, items: out.slice(0, 500) };
      } catch (e) { return { err: String(e) }; }
    },
    adgrant: function (payload) {
      try {
        const p = String(payload || '3:0').split(':');
        const kind = parseInt(p[0], 10);
        const idx = parseInt(p[1] == null ? '0' : p[1], 10) & 0xff;
        const addrs = { 2: 0xA4A60C, 3: 0xA4A674, 4: 0xA4A6A8 };
        const off = addrs[kind];
        if (!off) return { err: 'kind 2=gold 3=dia 4=adgold' };
        const before = readDiamonds();
        new NativeFunction(PROVIDER.base.add(off), 'uint64', ['uint8'])(idx);
        return { ok: true, kind: kind, idx: idx, before: before, after: readDiamonds() };
      } catch (e) { return { err: String(e) }; }
    },
    adclaim: function (payload) {
      try {
        const arg = parseInt(String(payload || '4'), 10) & 0xff;
        const before = readDiamonds();
        new NativeFunction(PROVIDER.base.add(OFFSETS.func.adsReward), 'uint64', ['uint8'])(arg);
        return { ok: true, arg: arg, before: before, after: readDiamonds() };
      } catch (e) { return { err: String(e) }; }
    },
    adstate: function () {
      try {
        const m = PROVIDER.base.add(0x548C898);
        const cp = new NativeFunction(PROVIDER.base.add(OFFSETS.func.currencyInfo), 'pointer', [])();
        const out = { mgr: m.toString(), busy: m.add(20).readU8(), kind: m.add(132).readU8(),
                      flag133: m.add(133).readU8(), timer: m.add(136).readU64().toString() };
        try { out.cool4650 = cp.add(4650).readU8(); } catch (e) {}
        try { out.cool4654 = cp.add(4654).readU8(); } catch (e) {}
        try { out.cool4648 = cp.add(4648).readU64().toString(); } catch (e) {}
        try { out.cool4652 = cp.add(4652).readU64().toString(); } catch (e) {}
        return out;
      } catch (e) { return { err: String(e) }; }
    },
    adforce: function (payload) {
      try {
        const kind = parseInt(String(payload || '4'), 10) & 0xff;
        const m = PROVIDER.base.add(0x548C898);
        m.add(20).writeU8(0);
        m.add(132).writeU8(kind);
        m.add(136).writeU64(0);
        const before = readDiamonds();
        new NativeFunction(PROVIDER.base.add(0x57C9A8), 'uint64', [])();
        return { ok: true, kind: kind, before: before, after: readDiamonds(),
                 mgr: { busy: m.add(20).readU8(), kind: m.add(132).readU8() } };
      } catch (e) { return { err: String(e) }; }
    },
    adreset: function () {
      try {
        const cp = new NativeFunction(PROVIDER.base.add(OFFSETS.func.currencyInfo), 'pointer', [])();
        const m = PROVIDER.base.add(0x548C898);
        cp.add(4648).writeU64(0);
        cp.add(4650).writeU8(1);
        cp.add(4652).writeU64(0);
        cp.add(4654).writeU8(1);
        cp.add(18568).writeU8(0);
        cp.add(18584).writeU8(0);
        m.add(20).writeU8(0);
        m.add(132).writeU8(0);
        m.add(136).writeU64(0);
        return { ok: true, state: { cool4Time: cp.add(4648).readU64().toString(),
                                   cool4: cp.add(4650).readU8(),
                                   cool5Time: cp.add(4652).readU64().toString(),
                                   cool5: cp.add(4654).readU8(),
                                   count18568: cp.add(18568).readU8(),
                                   count18584: cp.add(18584).readU8() } };
      } catch (e) { return { err: String(e) }; }
    },
    rawsend: function (payload) {
      try {
        const hex = String(payload || '').replace(/[^0-9a-fA-F]/g, '');
        if (!hex || hex.length % 2) return { err: 'even hex required' };
        const bytes = [];
        for (let i = 0; i < hex.length; i += 2) bytes.push(parseInt(hex.slice(i, i + 2), 16));
        const gp = PROVIDER.base.add(0x548C960).readPointer();
        if (gp.isNull()) return { err: 'null packet buffer' };
        const len = gp.add(0x20018).readU64().toNumber();
        gp.add(28 + len).writeByteArray(bytes);
        gp.add(0x20018).writeU64(len + bytes.length);
        new NativeFunction(PROVIDER.base.add(0xF0F3F0), 'uint64', [])();
        return { ok: true, hex: hex, prevLen: len };
      } catch (e) { return { err: String(e) }; }
    },
    tablescan: function (payload) {
      try {
        const b = PROVIDER.base;
        const table = b.add(0x5485BF8);
        const byId = new NativeFunction(b.add(0x16DB694), 'pointer', ['pointer', 'int32']);
        const p = String(payload || '');
        const pat = p.length ? p.toLowerCase() : '';
        const out = [];
        function add(rec, src, i) {
          if (rec.isNull()) return;
          let name = '', cat = '';
          try { name = rec.add(4).readCString() || ''; } catch (e) {}
          try { cat = rec.add(36).readCString() || ''; } catch (e) {}
          const cost = rec.add(41).readU32();
          const id = rec.add(32).readU32();
          if (!pat || (name + ' ' + cat).toLowerCase().indexOf(pat) >= 0)
            out.push({ src: src, i: i, id: id, name: name, cat: cat, cost: cost });
        }
        for (let i = 0; i < 1200; i++) add(byId(table, i), 'id', i);
        [224, 272].forEach(function (off) {
          try {
            const begin = table.add(off).readPointer();
            const end = table.add(off + 8).readPointer();
            const n = Math.min(2000, end.sub(begin).toInt32() / 8);
            for (let i = 0; i < n; i++) add(begin.add(i * 8).readPointer(), 'vec' + off, i);
          } catch (e) {}
        });
        return { count: out.length, items: out.slice(0, 400) };
      } catch (e) { return { err: String(e) }; }
    },
    itemscan: function (payload) {
      try {
        const b = PROVIDER.base;
        const get = new NativeFunction(b.add(0x16DAC34), 'pointer', ['pointer', 'uint32']);
        const table = b.add(0x5485BF8);
        const p = String(payload || '');
        const pat = p.length ? p.toLowerCase() : '';
        const out = [];
        for (let i = 0; i < 1200; i++) {
          try {
            const rec = get(table, i >>> 0);
            if (rec.isNull()) continue;
            let name = '', cat = '';
            try { name = rec.add(4).readCString() || ''; } catch (e) {}
            try { cat = rec.add(36).readCString() || ''; } catch (e) {}
            const cost = rec.add(41).readU32();
            if (!pat || (name + ' ' + cat).toLowerCase().indexOf(pat) >= 0)
              out.push({ i: i, name: name, cat: cat, cost: cost });
          } catch (e) {}
        }
        return { count: out.length, items: out.slice(0, 200) };
      } catch (e) { return { err: String(e) }; }
    },
    event19: function () {
      try {
        const b = PROVIDER.base;
        const getMgr = new NativeFunction(b.add(0x115FA84), 'pointer', []);
        const check = new NativeFunction(b.add(0x115FD8C), 'int32', ['pointer', 'uint32']);
        const mask = new NativeFunction(b.add(0x115FFD4), 'bool', ['pointer', 'int32']);
        const mgr = getMgr();
        const statusBuf = Memory.alloc(4);
        const status = check(mgr, 19);
        statusBuf.writeU32(status >>> 0);
        return { mgr: mgr.toString(), status: status, freeBit: !!mask(statusBuf, 8),
                 capturedFree: PROVIDER.renameFreeFlag, capturedMode: PROVIDER.renameMode };
      } catch (e) { return { err: String(e) }; }
    },
    renamemode: function (payload) {
      try {
        const p = String(payload).split(':');
        return renameByHex(p[0] || '', parseInt(p[1] == null ? '0' : p[1], 10));
      } catch (e) { return { err: String(e) }; }
    },
    pkton: function () { PROVIDER.pktLog = []; PROVIDER.pktTrace = true; return { ok: true }; },
    pktoff: function () { PROVIDER.pktTrace = false; return { ok: true, hits: PROVIDER.pktHits, raw: PROVIDER.pktRaw, log: PROVIDER.pktLog }; },
    state: function () {
      let team = -1;
      const stSelf = liveSelf(true) || localChar();
      try { if (stSelf && !stSelf.isNull()) team = stSelf.add(OFFSETS.user.team).readU8(); } catch (e) {}
      return { running: true, inMatch: (Date.now() - PROVIDER.lastSeen) < 2000,
        users: Object.keys(PROVIDER.users).length, enemies: (ESP.players || []).length,
        cam: !!PROVIDER.cam, team: team,
        map: (function () { try { return PROVIDER.base.add(OFFSETS.global.mapType).readU8(); } catch (e) { return -1; } })(),
        mode: (function () { try { return PROVIDER.base.add(OFFSETS.global.mode).readU8(); } catch (e) { return -1; } })(),
        modeName: modeName(),
        flags: { esp: ESP.enabled, box: ESP.showBox, trace: ESP.showTrace,
                 counter: ESP.showCounter, name: ESP.showName, hp: ESP.showHp,
                 dist: ESP.showDist, teamMode: ESP.teamMode, colors: ESP.colors,
                 barH: ESP.barH, barFS: ESP.barFS, barA: ESP.barA,
                 aim: PROVIDER.aim, lastTarget: PROVIDER._lastTarget, guns: PROVIDER.guns,
                 speed: PROVIDER.speed, speedSelf: PROVIDER._dbg.speedSelf || 0 },
        dbg: { frame: ESP._frame || 0, drawErr: ESP._drawErr || null,
               layers: (ESP.layers || []).length, traces: (ESP.traces || []).length,
               texts: (ESP.texts || []).length, players: (ESP.players || []).length,
               box0: (function () { try { return ESP.layers[0] ? ESP.layers[0].isHidden() : null; } catch (e) { return 'err'; } })(),
               trace0: (function () { try { var t = ESP.traces[0]; if (!t) return null;
                 if (t.mode === 'line') return { m: 'line', hid: t.view.isHidden() };
                 return { m: 'dots', hid: t.view[0].isHidden() }; } catch (e) { return 'err ' + e; } })(),
               cnt0: (function () { try { return ESP.counter ? ESP.counter.isHidden() : null; } catch (e) { return 'err'; } })(),
               fov: PROVIDER.fovCircle, aimDiag: PROVIDER._dbg.aim, vel: PROVIDER._dbg.vel, dlReady: !!ESP._dl, dlFrames: ESP._dlFrames || 0, fallback: !!ESP._perfFallback,
               dmg: PROVIDER._dbg.dmg, friendBlock: PROVIDER._dbg.friendBlock || 0, friendBlockLast: PROVIDER._dbg.friendBlockLast || null,
               dmgH: PROVIDER._dbg.dmgH, dmgB: PROVIDER._dbg.dmgB,
               psW: PROVIDER._dbg.psW, psR: PROVIDER._dbg.psR, psBase: PROVIDER._dbg.psBase,
               hole: PROVIDER._dbg.hole || null,
               respawnArm: PROVIDER._dbg.respawnArm || 0, respawnCall: PROVIDER._dbg.respawnCall || 0,
                respawnStale: PROVIDER._dbg.respawnStale || 0, respawnCoord: PROVIDER._dbg.respawnCoord || 0,
                respawnErr: PROVIDER._dbg.respawnErr || 0, tpReject: PROVIDER._dbg.tpReject || 0,
                tpStale: PROVIDER._dbg.tpStale || 0, tpCoord: PROVIDER._dbg.tpCoord || 0,
                tpLast: PROVIDER._dbg.tpLast || '-', respawnLast: PROVIDER._dbg.respawnLast || '-',
                actionRepair: PROVIDER._dbg.actionRepair || 0, actionLast: PROVIDER._dbg.actionLast || '-',
                actionFault: PROVIDER._dbg.actionFault || 0, actionFaultLast: PROVIDER._dbg.actionFaultLast || '-',
                spritePatch: PROVIDER._dbg.spritePatch || 0,
          spriteCleanupPatch: PROVIDER._dbg.spriteCleanupPatch || 0,
          antiKickPatch: PROVIDER._dbg.antiKickPatch || 0,
                fullscreenBoot: PROVIDER.fs.bootHits || 0,
                fullscreenBootLast: PROVIDER.fs.bootLast || '-',
                fullscreenHooks: (PROVIDER.fs.bootHook || 0) + '/' + (PROVIDER.fs.layoutHook || 0),
                rename: PROVIDER.renameLast || null,
                milkFire: PROVIDER._dbg.milkFire || 0, milkMap: PROVIDER._dbg.milkMap == null ? -1 : PROVIDER._dbg.milkMap,
                self: dbgSelf(), plist: dbgPlayers(),
                itemErr: (typeof ESP !== 'undefined' && ESP._itemErr) || null } };
    }
  };
} catch (e) { console.log('[esp-prov] rpc err ' + e); }
