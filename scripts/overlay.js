'use strict';


const CMD_FILE_CANDIDATES = [
  '/var/mobile/Containers/Data/Application/3414B779-1391-46C9-A177-AE8F93410D2D/Documents/esp_cmd.txt',
  '/var/tmp/esp_cmd.txt',
];

const ESP = {
  enabled: true, showBox: true, showName: true, showHp: true, showDist: true,
  showTrace: true, showCounter: true, showFov: true,
  frameW: 2, traceW: 2, fovW: 2, lineA: 1.0, boxfillA: 0.35,
  barH: 14, barFS: 11, barA: 0.55,
  colors: { box: '#ff3b30', boxfill: '#000000', trace: '#30d158', name: '#ffffff',
            hp: '#ffffff', dist: '#ffffff', counter: '#ffffff', fov: '#ffffff',
            bar: '#000000', bartext: '#ffffff' },
  boxScale: 1.0,          
  charH: 8.0,
  teamMode: 'enemy',      
  players: [],           
  layers: [], texts: [], traces: [], st: {}, slot: [],
  win: null, container: null, screen: null, cmdPath: null, statusLabel: null, counter: null, fovView: null,
  tpBtn: null, tpHostWindow: null, _tpOx: 0, _tpOy: 0, _tpBx: 0, _tpBy: 0,
  _tpMoved: false, _tpBusy: false, _tpHandler: null, _tpCls: null, _tpPan: null,
  tpVisible: true,
  kbBtn: null, kbHostWindow: null, _kbOx: 0, _kbOy: 0, _kbBx: 0, _kbBy: 0,
  _kbMoved: false, _kbBusy: false, _kbHandler: null, _kbCls: null, _kbPan: null,
  kbVisible: true,
  aimBtn: null, aimHostWindow: null, _aimOx: 0, _aimOy: 0, _aimBx: 0, _aimBy: 0,
  _aimMoved: false, _aimBusy: false, _aimHandler: null, _aimCls: null, _aimPan: null,
  aimVisible: true,
  kbtnTarget: 'near',
  _cleanupToken: null, _cleanupWeakId: null,
  _dl: null, _dlHandler: null, _dlCls: null, _dlFrames: 0,
  _perfFallback: false, _perfTimer: 0, _drawBusy: false,
  _ox: 0, _oy: 0, _fovOn: null, _fovX: 1e9, _fovY: 1e9, _fovD: -1, _fovR: -1,
  dmask: 0,
};

function elog() {
  const a = Array.prototype.slice.call(arguments);
  console.log('[esp] ' + a.join(' '));
}
function itemErr(tag, e) {
  const m = tag + ': ' + ('' + e).slice(0, 200);
  if (ESP._itemErr !== m) { ESP._itemErr = m; elog('draw item err ' + m); }
}

function homeDir() {
  try {
    const f = new NativeFunction(Module.getGlobalExportByName('NSHomeDirectory'), 'pointer', []);
    return new ObjC.Object(f()).toString();
  } catch (e) { return null; }
}


function tpIsOverlayWindow(candidate) {
  try { return !!(ESP.win && candidate.equals(ESP.win)); } catch (e) { return false; }
}

function tpGetForegroundWindow() {
  const app = ObjC.classes.UIApplication.sharedApplication();

  
  try {
    const sceneSet = app.connectedScenes();
    const scenes = sceneSet ? sceneSet.allObjects() : null;
    if (scenes) {
      const sceneCount = Number(scenes.count());
      for (let i = 0; i < sceneCount; i++) {
        const scene = scenes.objectAtIndex_(i);
        if (Number(scene.activationState()) !== 0) continue; 

        try {
          const key = scene.keyWindow();
          if (key && !key.isHidden() && !tpIsOverlayWindow(key)) return key;
        } catch (e) {}

        const wins = scene.windows();
        const count = Number(wins.count());
        let fallback = null;
        for (let j = 0; j < count; j++) {
          const candidate = wins.objectAtIndex_(j);
          if (candidate.isHidden() || tpIsOverlayWindow(candidate)) continue;
          if (Number(candidate.alpha()) < 0.01) continue;
          if (candidate.isKeyWindow()) return candidate;
          if (!fallback) fallback = candidate;
        }
        if (fallback) return fallback;
      }
    }
  } catch (e) {
    elog('tp scene lookup warn ' + e);
  }

  
  try {
    const key = app.keyWindow();
    if (key && !key.isHidden() && !tpIsOverlayWindow(key)) return key;
  } catch (e) {}

  try {
    const wins = app.windows();
    const count = Number(wins.count());
    let fallback = null;
    for (let i = 0; i < count; i++) {
      const candidate = wins.objectAtIndex_(i);
      if (candidate.isHidden() || tpIsOverlayWindow(candidate)) continue;
      if (Number(candidate.alpha()) < 0.01) continue;
      if (candidate.isKeyWindow()) return candidate;
      if (!fallback) fallback = candidate;
    }
    if (fallback) return fallback;
  } catch (e) {
    elog('tp legacy window lookup warn ' + e);
  }
  return null;
}

function tpOnTap() {
  if (ESP._tpBusy) return;
  ESP._tpBusy = true;
  try {
    if (typeof teleportNearest !== 'function') {
      elog('tp tap ignored: teleport handler unavailable');
      return;
    }
    const ok = teleportNearest();
    elog(ok ? 'tp button tap ok' : 'tp button tap: no valid target/self');
  } catch (e) {
    elog('tp button tap err ' + e + (e && e.stack ? ' | ' + e.stack : ''));
  } finally {
    ESP._tpBusy = false;
  }
}

function kbOnTap() {
  if (ESP._kbBusy) return;
  ESP._kbBusy = true;
  try {
    if (typeof firePacket !== 'function') {
      elog('kb tap ignored: packet handler unavailable');
      return;
    }
    const mode = ESP.kbtnTarget === 'all' ? 'all' : 'near';
    let targets = [];
    if (typeof knockbackTargets === 'function') {
      targets = knockbackTargets(mode) || [];
    } else if (typeof nearestKnockbackTarget === 'function') {
      const t = nearestKnockbackTarget();
      if (t) targets = [t];
    }
    if (!targets.length) {
      elog('kb button tap: no target in ' + mode + ' mode');
      return;
    }
    let ok = true;
    for (let i = 0; i < targets.length; i++) {
      try {
        if (firePacket('knockback', targets[i]) === false) ok = false;
      } catch (e) {
        ok = false;
        elog('kb tap target ' + i + ' err ' + e);
      }
    }
    elog(ok ? ('kb button tap ok mode=' + mode + ' n=' + targets.length) :
      ('kb button tap fail mode=' + mode + ' n=' + targets.length));
  } catch (e) {
    elog('kb button tap err ' + e + (e && e.stack ? ' | ' + e.stack : ''));
  } finally {
    ESP._kbBusy = false;
  }
}

function aimButtonColor(on) {
  try {
    if (on) return ObjC.classes.UIColor.colorWithRed_green_blue_alpha_(0.18, 0.84, 0.31, 1);
    return ObjC.classes.UIColor.colorWithRed_green_blue_alpha_(1, 0.23, 0.22, 1);
  } catch (e) { return ObjC.classes.UIColor.whiteColor(); }
}
function refreshAimButton() {
  const btn = ESP.aimBtn;
  if (!btn) return false;
  let on = false;
  try { on = !!(PROVIDER && PROVIDER.aim && PROVIDER.aim.on); } catch (e) {}
  try { btn.setTitleColor_forState_(aimButtonColor(on), 0); } catch (e) { return false; }
  return true;
}
function aimOnTap() {
  if (ESP._aimBusy) return;
  ESP._aimBusy = true;
  try {
    if (!PROVIDER || !PROVIDER.aim) {
      elog('aim tap ignored: aim state unavailable');
      return;
    }
    PROVIDER.aim.on = !PROVIDER.aim.on;
    refreshAimButton();
    elog('aim button tap ' + (PROVIDER.aim.on ? 'on' : 'off'));
  } catch (e) {
    elog('aim button tap err ' + e + (e && e.stack ? ' | ' + e.stack : ''));
  } finally {
    ESP._aimBusy = false;
  }
}

function tpPoint(p) {
  if (p && p.x !== undefined && p.y !== undefined) {
    return { x: Number(p.x), y: Number(p.y) };
  }
  return { x: Number(p[0]), y: Number(p[1]) };
}


const _tpSels = {};
function tpSel(name) {
  if (!_tpSels[name]) {
    const f = new NativeFunction(Module.getGlobalExportByName('sel_registerName'), 'pointer', ['pointer']);
    _tpSels[name] = f(Memory.allocUtf8String(name));
  }
  return _tpSels[name];
}

function tpOnPan(rec) {
  try {
    const btn = ESP.tpBtn;
    const host = ESP.tpHostWindow;
    if (!btn || !host) return;

    const state = Number(rec.state());
    const size = 56;

    if (state === 1) { 
      const frame = btn.frame();
      ESP._tpMoved = false;
      ESP._tpBx = Number(frame[0][0]);
      ESP._tpBy = Number(frame[0][1]);
      elog('tp drag began at ' + ESP._tpBx + ',' + ESP._tpBy);
      return;
    }

    if (state === 2) { 
      const delta = tpPoint(rec.translationInView_(host));
      if (!isFinite(delta.x) || !isFinite(delta.y)) return;
      if (Math.abs(delta.x) + Math.abs(delta.y) > 2) ESP._tpMoved = true;

      const bounds = host.bounds();
      const minX = Number(bounds[0][0]);
      const minY = Number(bounds[0][1]);
      const maxX = minX + Number(bounds[1][0]) - size;
      const maxY = minY + Number(bounds[1][1]) - size;
      ESP._tpOx = Math.max(minX, Math.min(maxX, ESP._tpBx + delta.x));
      ESP._tpOy = Math.max(minY, Math.min(maxY, ESP._tpBy + delta.y));
      btn.setFrame_([[ESP._tpOx, ESP._tpOy], [size, size]]);
      return;
    }

    if (state === 3) {
      elog('tp drag ended moved=' + ESP._tpMoved);
      return;
    }

    if (state === 4 || state === 5) {
      elog('tp drag cancelled/failed state=' + state);
    }
  } catch (e) {
    elog('tp pan err ' + e + (e && e.stack ? ' | ' + e.stack : ''));
  }
}

function kbOnPan(rec) {
  try {
    const btn = ESP.kbBtn;
    const host = ESP.kbHostWindow;
    if (!btn || !host) return;

    const state = Number(rec.state());
    const size = 56;

    if (state === 1) {
      const frame = btn.frame();
      ESP._kbMoved = false;
      ESP._kbBx = Number(frame[0][0]);
      ESP._kbBy = Number(frame[0][1]);
      elog('kb drag began at ' + ESP._kbBx + ',' + ESP._kbBy);
      return;
    }

    if (state === 2) {
      const delta = tpPoint(rec.translationInView_(host));
      if (!isFinite(delta.x) || !isFinite(delta.y)) return;
      if (Math.abs(delta.x) + Math.abs(delta.y) > 2) ESP._kbMoved = true;

      const bounds = host.bounds();
      const minX = Number(bounds[0][0]);
      const minY = Number(bounds[0][1]);
      const maxX = minX + Number(bounds[1][0]) - size;
      const maxY = minY + Number(bounds[1][1]) - size;
      ESP._kbOx = Math.max(minX, Math.min(maxX, ESP._kbBx + delta.x));
      ESP._kbOy = Math.max(minY, Math.min(maxY, ESP._kbBy + delta.y));
      btn.setFrame_([[ESP._kbOx, ESP._kbOy], [size, size]]);
      return;
    }

    if (state === 3) {
      elog('kb drag ended moved=' + ESP._kbMoved);
      return;
    }

    if (state === 4 || state === 5) {
      elog('kb drag cancelled/failed state=' + state);
    }
  } catch (e) {
    elog('kb pan err ' + e + (e && e.stack ? ' | ' + e.stack : ''));
  }
}

function aimOnPan(rec) {
  try {
    const btn = ESP.aimBtn;
    const host = ESP.aimHostWindow;
    if (!btn || !host) return;

    const state = Number(rec.state());
    const size = 56;

    if (state === 1) {
      const frame = btn.frame();
      ESP._aimMoved = false;
      ESP._aimBx = Number(frame[0][0]);
      ESP._aimBy = Number(frame[0][1]);
      elog('aim drag began at ' + ESP._aimBx + ',' + ESP._aimBy);
      return;
    }

    if (state === 2) {
      const delta = tpPoint(rec.translationInView_(host));
      if (!isFinite(delta.x) || !isFinite(delta.y)) return;
      if (Math.abs(delta.x) + Math.abs(delta.y) > 2) ESP._aimMoved = true;

      const bounds = host.bounds();
      const minX = Number(bounds[0][0]);
      const minY = Number(bounds[0][1]);
      const maxX = minX + Number(bounds[1][0]) - size;
      const maxY = minY + Number(bounds[1][1]) - size;
      ESP._aimOx = Math.max(minX, Math.min(maxX, ESP._aimBx + delta.x));
      ESP._aimOy = Math.max(minY, Math.min(maxY, ESP._aimBy + delta.y));
      btn.setFrame_([[ESP._aimOx, ESP._aimOy], [size, size]]);
      return;
    }

    if (state === 3) {
      elog('aim drag ended moved=' + ESP._aimMoved);
      return;
    }

    if (state === 4 || state === 5) {
      elog('aim drag cancelled/failed state=' + state);
    }
  } catch (e) {
    elog('aim pan err ' + e + (e && e.stack ? ' | ' + e.stack : ''));
  }
}


function installOverlayCleanup() {
  if (ESP._cleanupToken || typeof Script === 'undefined' ||
      typeof Script.bindWeak !== 'function' || typeof Script.pin !== 'function') return;

  const token = {};
  ESP._cleanupToken = token;
  ESP._cleanupWeakId = Script.bindWeak(token, function () {
    let pinned = false;
    try {
      Script.pin();
      pinned = true;
    } catch (e) {
      elog('cleanup pin err ' + e);
    }

    const cleanup = function () {
      try {
        if (ESP._dl) {
          try { ESP._dl.invalidate(); } catch (e) {}
        }
        if (ESP._perfTimer) {
          try { clearInterval(ESP._perfTimer); } catch (e) {}
          ESP._perfTimer = 0;
        }
        ESP._perfFallback = false;
        if (ESP.tpBtn) {
          try {
            if (ESP._tpPan) ESP.tpBtn.removeGestureRecognizer_(ESP._tpPan);
          } catch (e) {}
          try {
            if (ESP._tpHandler) {
              ESP.tpBtn.removeTarget_action_forControlEvents_(ESP._tpHandler, tpSel('onTap'), 64);
            }
          } catch (e) {}
          ESP.tpBtn.setHidden_(true);
          ESP.tpBtn.removeFromSuperview();
        }
        if (ESP.kbBtn) {
          try {
            if (ESP._kbPan) ESP.kbBtn.removeGestureRecognizer_(ESP._kbPan);
          } catch (e) {}
          try {
            if (ESP._kbHandler) {
              ESP.kbBtn.removeTarget_action_forControlEvents_(ESP._kbHandler, tpSel('onTap'), 64);
            }
          } catch (e) {}
          ESP.kbBtn.setHidden_(true);
          ESP.kbBtn.removeFromSuperview();
        }
        if (ESP.aimBtn) {
          try {
            if (ESP._aimPan) ESP.aimBtn.removeGestureRecognizer_(ESP._aimPan);
          } catch (e) {}
          try {
            if (ESP._aimHandler) {
              ESP.aimBtn.removeTarget_action_forControlEvents_(ESP._aimHandler, tpSel('onTap'), 64);
            }
          } catch (e) {}
          ESP.aimBtn.setHidden_(true);
          ESP.aimBtn.removeFromSuperview();
        }
        if (ESP.win) {
          ESP.win.setHidden_(true);
          ESP.win.setRootViewController_(NULL);
        }
      } catch (e) {
        elog('overlay cleanup err ' + e);
      } finally {
        ESP.tpBtn = null;
        ESP.tpHostWindow = null;
        ESP._tpPan = null;
        ESP._tpHandler = null;
        ESP._tpCls = null;
        ESP.kbBtn = null;
        ESP.kbHostWindow = null;
        ESP._kbPan = null;
        ESP._kbHandler = null;
        ESP._kbCls = null;
        ESP.aimBtn = null;
        ESP.aimHostWindow = null;
        ESP._aimPan = null;
        ESP._aimHandler = null;
        ESP._aimCls = null;
        ESP._dl = null;
        ESP._dlHandler = null;
        ESP._dlCls = null;
        ESP._dlFrames = 0;
        ESP._drawBusy = false;
        ESP.container = null;
        ESP.win = null;
        ESP.baseView = null;
        if (pinned) {
          try { Script.unpin(); } catch (e) { elog('cleanup unpin err ' + e); }
        }
      }
    };

    try {
      ObjC.schedule(ObjC.mainQueue, cleanup);
    } catch (e) {
      elog('cleanup schedule err ' + e);
      if (pinned) {
        try { Script.unpin(); } catch (unpinErr) { elog('cleanup unpin err ' + unpinErr); }
      }
    }
  });
}


function stopFallbackTimer() {
  if (ESP._perfTimer) {
    try { clearInterval(ESP._perfTimer); } catch (e) {}
    ESP._perfTimer = 0;
    ESP._perfFallback = false;
    elog('display link took over; fallback timer stopped');
  }
}

function installDisplayLink() {
  if (ESP._dl || ESP._perfTimer) return;
  if (typeof ObjC === 'undefined' || !ObjC.available) { tick(); return; }
  
  
  tick();
  try {
    const cls = ObjC.registerClass({
      super: ObjC.classes.NSObject,
      methods: {
        '- espDraw:': {
          retType: 'void',
          argTypes: ['object'],
          implementation: function () {
            ESP._dlFrames = (ESP._dlFrames || 0) + 1;
            if (ESP._dlFrames >= 2) stopFallbackTimer();
            if (ESP._drawBusy) return;
            ESP._drawBusy = true;
            try { draw(); }
            catch (e) {
              if (!ESP._drawErr) {
                ESP._drawErr = ('' + e + ' || ' + (e && e.stack ? e.stack : 'none')).slice(0, 400);
                elog('draw err ' + e + ' || stack: ' + (e && e.stack ? e.stack : 'none'));
              }
            } finally {
              ESP._drawBusy = false;
            }
          }
        }
      }
    });
    const handler = cls.alloc().init();
    const link = ObjC.classes.CADisplayLink.displayLinkWithTarget_selector_(handler, tpSel('espDraw:'));
    if (!link) throw new Error('CADisplayLink returned null');
    try { link.setPreferredFramesPerSecond_(60); } catch (e) {}
    const loop = ObjC.classes.NSRunLoop.mainRunLoop();
    
    link.addToRunLoop_forMode_(loop, 'NSDefaultRunLoopMode');
    try { link.addToRunLoop_forMode_(loop, 'UITrackingRunLoopMode'); } catch (e) {}
    ESP._dl = link;
    ESP._dlHandler = handler;
    ESP._dlCls = cls;
    elog('display link ready; fallback timer still armed');
  } catch (e) {
    elog('display link err ' + e + ' | fallback timer stays on');
  }
}

function setupOverlay() {
  if (!ObjC.available) { elog('no ObjC'); return; }
  installOverlayCleanup();

  ObjC.schedule(ObjC.mainQueue, function () {
    try {
      
      const screen = ObjC.classes.UIScreen.mainScreen().bounds();
      const win = ObjC.classes.UIWindow.alloc().initWithFrame_(screen);
      win.setWindowLevel_(1000);
      win.setBackgroundColor_(ObjC.classes.UIColor.clearColor());
      win.setUserInteractionEnabled_(false);
      const rvc = ObjC.classes.UIViewController.alloc().init();
      win.setRootViewController_(rvc);
      win.setHidden_(false);
      const base = rvc.view();
      ESP.win = win;
      ESP.baseView = base;

      const container = ObjC.classes.UIView.alloc().initWithFrame_(screen);
      container.setUserInteractionEnabled_(false);
      base.addSubview_(container);
      ESP.container = container;
      ESP.screen = screen;
      ESP._ox = screen[1][0] / 2;
      ESP._oy = screen[1][1];

      const cw = screen[1][0];
      const cnt = ObjC.classes.UILabel.alloc().initWithFrame_([[cw / 2 - 160, 34], [320, 30]]);
      try { cnt.setFont_(ObjC.classes.UIFont.boldSystemFontOfSize_(17)); } catch (e) {}
      cnt.setTextColor_(colHex(ESP.colors.counter));
      cnt.setTextAlignment_(1);
      cnt.setBackgroundColor_(ObjC.classes.UIColor.clearColor());
      cnt.setText_('Enemies : 0');
      cnt.setHidden_(!ESP.showCounter);
      container.addSubview_(cnt);
      ESP.counter = cnt;

      const fv = ObjC.classes.UIView.alloc().initWithFrame_([[0, 0], [1, 1]]);
      fv.setBackgroundColor_(ObjC.classes.UIColor.clearColor());
      fv.layer().setBorderWidth_(ESP.fovW);
      fv.layer().setBorderColor_(colHex(ESP.colors.fov).CGColor());
      fv.setHidden_(true);
      container.addSubview_(fv);
      ESP.fovView = fv;

      
      
      let hostWindow = null, btn = null, pan = null;
      let kbBtn = null, kbPan = null;
      try {
        hostWindow = tpGetForegroundWindow();
        if (!hostWindow) throw new Error('foreground game UIWindow not found');

        const size = 56;
        const bounds = hostWindow.bounds();
        const width = Number(bounds[1][0]);
        const height = Number(bounds[1][1]);
        const bx = Math.max(Number(bounds[0][0]), Number(bounds[0][0]) + width - size - 24);
        const by = Math.max(Number(bounds[0][1]), Math.min(Number(bounds[0][1]) + height - size,
          Number(bounds[0][1]) + height * 0.40));

        
        const tpCls = ObjC.registerClass({
          super: ObjC.classes.NSObject,
          methods: {
            '- onPan:': {
              retType: 'void',
              argTypes: ['object'],
              implementation: function (rec) { tpOnPan(rec); }
            },
            '- onTap': {
              retType: 'void',
              argTypes: [],
              implementation: function () { tpOnTap(); }
            }
          }
        });
        const handler = tpCls.alloc().init();

        btn = ObjC.classes.UIButton.alloc().initWithFrame_([[bx, by], [size, size]]);
        btn.setUserInteractionEnabled_(true);
        btn.setExclusiveTouch_(true);
        btn.layer().setCornerRadius_(size / 2);
        btn.layer().setMasksToBounds_(true);
        btn.setBackgroundColor_(ObjC.classes.UIColor.colorWithRed_green_blue_alpha_(0, 0, 0, 0.40));
        btn.layer().setBorderWidth_(1);
        btn.layer().setBorderColor_(ObjC.classes.UIColor.colorWithWhite_alpha_(1, 0.22).CGColor());
        btn.setTitle_forState_('T', 0);
        btn.setTitleColor_forState_(ObjC.classes.UIColor.whiteColor(), 0);
        try { btn.titleLabel().setFont_(ObjC.classes.UIFont.boldSystemFontOfSize_(22)); } catch (e) {}

        
        
        btn.addTarget_action_forControlEvents_(handler, tpSel('onTap'), 64);
        pan = ObjC.classes.UIPanGestureRecognizer.alloc()
          .initWithTarget_action_(handler, tpSel('onPan:'));
        pan.setMinimumNumberOfTouches_(1);
        pan.setCancelsTouchesInView_(true);
        pan.setDelaysTouchesBegan_(false);
        btn.addGestureRecognizer_(pan);

        btn.setHidden_(!ESP.tpVisible);
        hostWindow.addSubview_(btn);
        hostWindow.bringSubviewToFront_(btn);

        ESP.tpHostWindow = hostWindow;
        ESP.tpBtn = btn;
        ESP._tpHandler = handler;
        ESP._tpCls = tpCls;
        ESP._tpPan = pan;
        ESP._tpOx = bx;
        ESP._tpOy = by;
        ESP._tpBx = bx;
        ESP._tpBy = by;
        ESP._tpMoved = false;

        elog('tp button ready on game window class=' + hostWindow.$className +
          ' key=' + hostWindow.isKeyWindow() + ' bounds=' + JSON.stringify(bounds));
      } catch (e) {
        try {
          if (btn) {
            if (pan) btn.removeGestureRecognizer_(pan);
            btn.removeFromSuperview();
          }
        } catch (cleanupErr) {
          elog('tp button rollback err ' + cleanupErr);
        }
        ESP.tpHostWindow = null;
        ESP.tpBtn = null;
        ESP._tpHandler = null;
        ESP._tpCls = null;
        ESP._tpPan = null;
        elog('tp button setup err ' + e + (e && e.stack ? ' | ' + e.stack : ''));
      }

      
      
      try {
        if (!hostWindow) throw new Error('no host window for kb button');
        const size = 56;
        const bounds = hostWindow.bounds();
        const minX = Number(bounds[0][0]);
        const minY = Number(bounds[0][1]);
        const kx = Math.max(minX, Math.min(minX + Number(bounds[1][0]) - size, ESP._tpOx));
        const ky = Math.max(minY, Math.min(minY + Number(bounds[1][1]) - size, ESP._tpOy + size + 10));

        const kbCls = ObjC.registerClass({
          super: ObjC.classes.NSObject,
          methods: {
            '- onPan:': {
              retType: 'void',
              argTypes: ['object'],
              implementation: function (rec) { kbOnPan(rec); }
            },
            '- onTap': {
              retType: 'void',
              argTypes: [],
              implementation: function () { kbOnTap(); }
            }
          }
        });
        const kbHandler = kbCls.alloc().init();

        kbBtn = ObjC.classes.UIButton.alloc().initWithFrame_([[kx, ky], [size, size]]);
        kbBtn.setUserInteractionEnabled_(true);
        kbBtn.setExclusiveTouch_(true);
        kbBtn.layer().setCornerRadius_(size / 2);
        kbBtn.layer().setMasksToBounds_(true);
        kbBtn.setBackgroundColor_(ObjC.classes.UIColor.colorWithRed_green_blue_alpha_(0, 0, 0, 0.40));
        kbBtn.layer().setBorderWidth_(1);
        kbBtn.layer().setBorderColor_(ObjC.classes.UIColor.colorWithWhite_alpha_(1, 0.22).CGColor());
        kbBtn.setTitle_forState_('K', 0);
        kbBtn.setTitleColor_forState_(ObjC.classes.UIColor.whiteColor(), 0);
        try { kbBtn.titleLabel().setFont_(ObjC.classes.UIFont.boldSystemFontOfSize_(22)); } catch (e) {}

        kbBtn.addTarget_action_forControlEvents_(kbHandler, tpSel('onTap'), 64);
        kbPan = ObjC.classes.UIPanGestureRecognizer.alloc()
          .initWithTarget_action_(kbHandler, tpSel('onPan:'));
        kbPan.setMinimumNumberOfTouches_(1);
        kbPan.setCancelsTouchesInView_(true);
        kbPan.setDelaysTouchesBegan_(false);
        kbBtn.addGestureRecognizer_(kbPan);

        kbBtn.setHidden_(!ESP.kbVisible);
        hostWindow.addSubview_(kbBtn);
        hostWindow.bringSubviewToFront_(kbBtn);

        ESP.kbHostWindow = hostWindow;
        ESP.kbBtn = kbBtn;
        ESP._kbHandler = kbHandler;
        ESP._kbCls = kbCls;
        ESP._kbPan = kbPan;
        ESP._kbOx = kx;
        ESP._kbOy = ky;
        ESP._kbBx = kx;
        ESP._kbBy = ky;
        ESP._kbMoved = false;

        elog('kb button ready on game window class=' + hostWindow.$className +
          ' key=' + hostWindow.isKeyWindow() + ' bounds=' + JSON.stringify(bounds));
      } catch (e) {
        try {
          if (kbBtn) {
            if (kbPan) kbBtn.removeGestureRecognizer_(kbPan);
            kbBtn.removeFromSuperview();
          }
        } catch (cleanupErr) {
          elog('kb button rollback err ' + cleanupErr);
        }
        ESP.kbHostWindow = null;
        ESP.kbBtn = null;
        ESP._kbHandler = null;
        ESP._kbCls = null;
        ESP._kbPan = null;
        elog('kb button setup err ' + e + (e && e.stack ? ' | ' + e.stack : ''));
      }

      
      let aimBtn = null, aimPan = null;
      try {
        if (!hostWindow) throw new Error('no host window for aim button');
        const size = 56;
        const bounds = hostWindow.bounds();
        const minX = Number(bounds[0][0]);
        const minY = Number(bounds[0][1]);
        const ax = Math.max(minX, Math.min(minX + Number(bounds[1][0]) - size, ESP._kbOx));
        const ay = Math.max(minY, Math.min(minY + Number(bounds[1][1]) - size, ESP._kbOy + size + 10));

        const aimCls = ObjC.registerClass({
          super: ObjC.classes.NSObject,
          methods: {
            '- onPan:': {
              retType: 'void',
              argTypes: ['object'],
              implementation: function (rec) { aimOnPan(rec); }
            },
            '- onTap': {
              retType: 'void',
              argTypes: [],
              implementation: function () { aimOnTap(); }
            }
          }
        });
        const aimHandler = aimCls.alloc().init();

        aimBtn = ObjC.classes.UIButton.alloc().initWithFrame_([[ax, ay], [size, size]]);
        aimBtn.setUserInteractionEnabled_(true);
        aimBtn.setExclusiveTouch_(true);
        aimBtn.layer().setCornerRadius_(size / 2);
        aimBtn.layer().setMasksToBounds_(true);
        aimBtn.setBackgroundColor_(ObjC.classes.UIColor.colorWithRed_green_blue_alpha_(0, 0, 0, 0.40));
        aimBtn.layer().setBorderWidth_(1);
        aimBtn.layer().setBorderColor_(ObjC.classes.UIColor.colorWithWhite_alpha_(1, 0.22).CGColor());
        aimBtn.setTitle_forState_('AIM', 0);
        try { aimBtn.titleLabel().setFont_(ObjC.classes.UIFont.boldSystemFontOfSize_(17)); } catch (e) {}

        ESP.aimBtn = aimBtn;
        ESP.aimHostWindow = hostWindow;
        ESP._aimHandler = aimHandler;
        ESP._aimCls = aimCls;
        refreshAimButton();

        aimBtn.addTarget_action_forControlEvents_(aimHandler, tpSel('onTap'), 64);
        aimPan = ObjC.classes.UIPanGestureRecognizer.alloc()
          .initWithTarget_action_(aimHandler, tpSel('onPan:'));
        aimPan.setMinimumNumberOfTouches_(1);
        aimPan.setCancelsTouchesInView_(true);
        aimPan.setDelaysTouchesBegan_(false);
        aimBtn.addGestureRecognizer_(aimPan);

        ESP._aimPan = aimPan;
        ESP._aimOx = ax;
        ESP._aimOy = ay;
        ESP._aimBx = ax;
        ESP._aimBy = ay;
        ESP._aimMoved = false;

        aimBtn.setHidden_(!ESP.aimVisible);
        hostWindow.addSubview_(aimBtn);
        hostWindow.bringSubviewToFront_(aimBtn);

        elog('aim button ready on game window class=' + hostWindow.$className +
          ' key=' + hostWindow.isKeyWindow() + ' title=AIM color=' +
          (PROVIDER.aim.on ? 'green' : 'red'));
      } catch (e) {
        try {
          if (aimBtn) {
            if (aimPan) aimBtn.removeGestureRecognizer_(aimPan);
            aimBtn.removeFromSuperview();
          }
        } catch (cleanupErr) {
          elog('aim button rollback err ' + cleanupErr);
        }
        ESP.aimHostWindow = null;
        ESP.aimBtn = null;
        ESP._aimHandler = null;
        ESP._aimCls = null;
        ESP._aimPan = null;
        elog('aim button setup err ' + e + (e && e.stack ? ' | ' + e.stack : ''));
      }

      installDisplayLink();
      elog('overlay attached', screen);
    } catch (e) {
      elog('overlay setup err ' + e + (e && e.stack ? ' | ' + e.stack : ''));
    }
  });
}

function colHex(h) {
  try {
    h = ('' + h).replace('#', '');
    if (!/^[0-9a-fA-F]{6}$/.test(h)) return ObjC.classes.UIColor.whiteColor();
    const r = parseInt(h.substr(0, 2), 16) / 255, g = parseInt(h.substr(2, 2), 16) / 255,
      b = parseInt(h.substr(4, 2), 16) / 255;
    return ObjC.classes.UIColor.colorWithRed_green_blue_alpha_(r, g, b, 1);
  } catch (e) { return ObjC.classes.UIColor.whiteColor(); }
}
function applyColors() {
  try {
    const bc = colHex(ESP.colors.box), tc = colHex(ESP.colors.trace), xc = colHex(ESP.colors.counter);
    const la = Math.max(0.05, Math.min(1, ESP.lineA));
    for (const v of ESP.layers) {
      v.layer().setBorderWidth_(ESP.frameW);
      v.layer().setBorderColor_(bc.colorWithAlphaComponent_(la).CGColor());
      v.setBackgroundColor_(colHex(ESP.colors.boxfill).colorWithAlphaComponent_(Math.max(0.02, Math.min(1, ESP.boxfillA))));
    }
    if (ESP.traces.length) for (const tr of ESP.traces) {
      const tca = tc.colorWithAlphaComponent_(la);
      if (tr.mode === 'line') tr.view.setBackgroundColor_(tca);
      else for (let k = 0; k < tr.view.length; k++) tr.view[k].setBackgroundColor_(tca);
    }
    applyBarStyle();
    if (ESP.counter) ESP.counter.setTextColor_(xc);
    if (ESP.fovView) {
      ESP.fovView.layer().setBorderWidth_(ESP.fovW);
      ESP.fovView.layer().setBorderColor_(colHex(ESP.colors.fov).colorWithAlphaComponent_(Math.max(0.05, Math.min(1, ESP.lineA))).CGColor());
    }
    try { var sm = ESP.st || {}; Object.keys(sm).forEach(function (key) { var s = sm[key]; if (s) { s.x1 = 1e9; s.y1 = 1e9; } }); } catch (e) {}
  } catch (e) { elog('applyColors err ' + e); }
}

function mkBox() {
  const v = ObjC.classes.UIView.alloc().initWithFrame_([[0, 0], [1, 1]]);
  v.setBackgroundColor_(colHex(ESP.colors.boxfill).colorWithAlphaComponent_(Math.max(0.02, Math.min(1, ESP.boxfillA))));
  v.layer().setBorderWidth_(ESP.frameW);
  v.layer().setBorderColor_(colHex(ESP.colors.box).colorWithAlphaComponent_(Math.max(0.05, Math.min(1, ESP.lineA))).CGColor());
  v.setHidden_(true);
  ESP.container.addSubview_(v);
  return v;
}

function mkTexts() {
  const mk = function (align) {
    try {
      const t = ObjC.classes.UILabel.alloc().initWithFrame_([[0, 0], [10, 12]]);
      t.setFont_(ObjC.classes.UIFont.boldSystemFontOfSize_(Math.max(8, Math.min(16, ESP.barFS))));
      t.setTextColor_(colHex(ESP.colors.bartext));
      t.setTextAlignment_(align);
      t.setHidden_(true);
      ESP.container.addSubview_(t);
      return t;
    } catch (e) { return null; }
  };
  let bar = null;
  try {
    bar = ObjC.classes.UIView.alloc().initWithFrame_([[0, 0], [1, 1]]);
    bar.setBackgroundColor_(colHex(ESP.colors.bar));
    bar.setAlpha_(Math.max(0.1, Math.min(1, ESP.barA)));
    bar.layer().setCornerRadius_(3);
    bar.setHidden_(true);
    ESP.container.addSubview_(bar);
  } catch (e) {}
  return { bar: bar, name: mk(1) };
}


function applyBarStyle() {
  try {
    const bc = colHex(ESP.colors.bar), tc = colHex(ESP.colors.bartext);
    const fs = Math.max(8, Math.min(16, ESP.barFS));
    for (const to of ESP.texts) {
      if (!to) continue;
      if (to.bar) { to.bar.setBackgroundColor_(bc); to.bar.setAlpha_(Math.max(0.1, Math.min(1, ESP.barA))); }
      for (const k of ['name', 'hp', 'dist']) {
        if (to[k]) { to[k].setFont_(ObjC.classes.UIFont.boldSystemFontOfSize_(fs)); to[k].setTextColor_(tc); }
      }
    }
  } catch (e) {}
}

function setBoxIfChanged(v, st, p) {
  const x = p.x - p.w / 2, y = p.y - p.h / 2, w = p.w, h = p.h;
  if (Math.abs(st.bx - x) > 0.2 || Math.abs(st.by - y) > 0.2 ||
      Math.abs(st.bw - w) > 0.2 || Math.abs(st.bh - h) > 0.2) {
    v.setFrame_([[x, y], [w, h]]);
    st.bx = x; st.by = y; st.bw = w; st.bh = h;
  }
}
function hideTexts(to, st) {
  if (!to) return;
  if (st && st.txtOn === false) return;
  try { if (to.bar) to.bar.setHidden_(true); } catch (e) {}
  try { if (to.name) to.name.setHidden_(true); } catch (e) {}
  if (st) st.txtOn = false;
}


function updateTexts(to, st, p) {
  if (!to) return;
  if (!isFinite(p.x) || !isFinite(p.y) || !isFinite(p.h)) { hideTexts(to, st); return; }
  const parts = [];
  if (ESP.showName && (p.name || '') !== '') parts.push(p.name);
  if (ESP.showHp && p.hp !== undefined) parts.push('' + Math.round(p.hp));
  if (ESP.showDist && p.dist !== undefined) parts.push(Math.round(p.dist) + 'm');
  if (!parts.length) { hideTexts(to, st); return; }
  const txt = parts.join(' | ');
  const barH = Math.max(8, Math.min(30, ESP.barH));
  const barW = Math.max(120, Math.min(280, p.w + 40));
  const barX = p.x - barW / 2;
  const barY = p.y - p.h / 2 - barH - 3;
  if (st.txtOn !== true) {
    try { if (to.bar) to.bar.setHidden_(false); } catch (e) {}
    try { if (to.name) to.name.setHidden_(false); } catch (e) {}
    st.txtOn = true;
  }
  if (to.bar) {
    if (Math.abs(st.barx - barX) > 0.2 || Math.abs(st.bary - barY) > 0.2 || Math.abs(st.barw - barW) > 0.2) {
      to.bar.setFrame_([[barX, barY], [barW, barH]]);
      st.barx = barX; st.bary = barY; st.barw = barW;
    }
  }
  const layer = to.name;
  if (layer) {
    if (st.s0 !== txt) { layer.setText_(txt); st.s0 = txt; }
    if (Math.abs(st.sx0 - barX) > 0.2 || Math.abs(st.sy0 - barY) > 0.2 || Math.abs(st.sw0 - barW) > 0.2) {
      layer.setFrame_([[barX, barY], [barW, barH]]);
      st.sx0 = barX; st.sy0 = barY; st.sw0 = barW;
    }
  }
}
function mkTrace() {
  try {
    const v = ObjC.classes.UIView.alloc().initWithFrame_([[0, 0], [1, 2]]);
    v.setBackgroundColor_(colHex(ESP.colors.trace).colorWithAlphaComponent_(Math.max(0.05, Math.min(1, ESP.lineA))));
    v.layer().setAnchorPoint_([0.5, 0.5]);
    v.setHidden_(true);
    ESP.container.addSubview_(v);
    v.setTransform_([1, 0, 0, 1, 0, 0]);
    return { mode: 'line', view: v };
  } catch (e) {
    elog('mkTrace line err ' + e);
    const arr = [];
    for (let i = 0; i < 12; i++) {
      const v = ObjC.classes.UIView.alloc().initWithFrame_([[0, 0], [4, 4]]);
      v.setBackgroundColor_(colHex(ESP.colors.trace).colorWithAlphaComponent_(Math.max(0.05, Math.min(1, ESP.lineA))));
      v.layer().setCornerRadius_(2);
      v.setHidden_(true);
      ESP.container.addSubview_(v);
      arr.push(v);
    }
    return { mode: 'dots', view: arr };
  }
}
function traceSetVisible(tr, vis, st) {
  if (!tr) return;
  if (st && st.trOn === vis) return;
  if (tr.mode === 'line') {
    try { tr.view.setHidden_(!vis); } catch (e) {}
  } else {
    for (let k = 0; k < tr.view.length; k++) {
      try { tr.view[k].setHidden_(!vis); } catch (e) {}
    }
  }
  if (st) st.trOn = vis;
}
function setTrace(tr, st, ox, oy, x1, y1) {
  if (Math.abs(st.x1 - x1) < 1 && Math.abs(st.y1 - y1) < 1 && st.w === ESP.traceW) return;
  st.x1 = x1; st.y1 = y1; st.w = ESP.traceW;
  if (tr.mode === 'line') {
    const dx = x1 - ox, dy = y1 - oy;
    const len = Math.sqrt(dx * dx + dy * dy) || 1;
    const ang = Math.atan2(dy, dx);
    tr.view.layer().setBounds_([[0, 0], [len, ESP.traceW]]);
    tr.view.setCenter_([(ox + x1) / 2, (oy + y1) / 2]);
    tr.view.setTransform_([Math.cos(ang), Math.sin(ang), -Math.sin(ang), Math.cos(ang), 0, 0]);
  } else {
    const n = tr.view.length;
    for (let i = 0; i < n; i++) {
      const t = n === 1 ? 0 : i / (n - 1);
      tr.view[i].setFrame_([[ox + (x1 - ox) * t - 2, oy + (y1 - oy) * t - 2], [4, 4]]);
    }
  }
}

function draw() {
  if (!ESP.container) return;
  if (ESP.dmask >= 3) return;
  ESP._frame = (ESP._frame || 0) + 1;
  
  
  if (!PROVIDER.userKeys || !PROVIDER.userKeys.length) {
    ESP.players.length = 0;
    return;
  }
  
  
  try { if (PROVIDER.ready) providerTick(); } catch (e) {}
  const ps = ESP.enabled ? ESP.players : [];
  if (Date.now() - (ESP._stT || 0) > 1000) {
    ESP._stT = Date.now();
    const live = {};
    for (let i = 0; i < ps.length; i++) live[(ps[i] && ps[i].key) || ('i' + i)] = 1;
    Object.keys(ESP.st).forEach(function (key) { if (!live[key]) delete ESP.st[key]; });
  }
  if (ESP.counter) {
    const s = 'Enemies : ' + ps.length;
    if (s !== ESP._cntS) { ESP._cntS = s; ESP.counter.setText_(s); }
    const cOn = !!(ESP.enabled && ESP.showCounter);
    if (ESP._cOn !== cOn) { ESP._cOn = cOn; ESP.counter.setHidden_(!cOn); try { ESP.counter.setAlpha_(cOn ? 1 : 0); } catch (e) {} }
  }
  while (ESP.layers.length < ps.length) { ESP.layers.push(mkBox()); ESP.texts.push(mkTexts()); ESP.traces.push(mkTrace()); }
  if (!ESP.st || Array.isArray(ESP.st)) ESP.st = {};
  const vp = PROVIDER.vp;
  const ox = vp.x + vp.w * 0.5;
  const oy = vp.y + vp.h;
  if (ESP.fovView && ESP.dmask < 1) {
    const fc = PROVIDER.fovCircle;
    const fOn = !!(ESP.showFov && fc && fc.r > 1);
    if (ESP._fovOn !== fOn) {
      try { ESP.fovView.setHidden_(!fOn); } catch (e) {}
      ESP._fovOn = fOn;
    }
    if (fOn) {
      const rx = fc.rx || fc.r, ry = fc.ry || fc.r;
      const fx = fc.x - rx, fy = fc.y - ry, fw = rx * 2, fh = ry * 2;
      if (Math.abs(ESP._fovX - fx) > 0.2 || Math.abs(ESP._fovY - fy) > 0.2 ||
          Math.abs(ESP._fovD - fw) > 0.2 || Math.abs(ESP._fovH - fh) > 0.2) {
        try { ESP.fovView.setFrame_([[fx, fy], [fw, fh]]); } catch (e) {}
        ESP._fovX = fx; ESP._fovY = fy; ESP._fovD = fw; ESP._fovH = fh;
      }
      const cr = Math.min(rx, ry);
      if (Math.abs(ESP._fovR - cr) > 0.2) {
        try { ESP.fovView.layer().setCornerRadius_(cr); } catch (e) {}
        ESP._fovR = cr;
      }
    }
  }
  for (let i = 0; i < ESP.layers.length; i++) {
    if (ESP.dmask >= 2) break;
    const p = ps[i];
    const key = (p && p.key) || ('i' + i);
    const l = ESP.layers[i], to = ESP.texts[i], tr = ESP.traces[i];
    
    
    
    if (ESP.slot[i] !== key) {
      try { l.setHidden_(true); } catch (e) {}
      try { if (to) { if (to.bar) to.bar.setHidden_(true); if (to.name) to.name.setHidden_(true); } } catch (e) {}
      try { traceSetVisible(tr, false); } catch (e) {}
      ESP.slot[i] = key;
      const old = ESP.st[key];
      if (old) {
        old.bx = 1e9; old.by = 1e9; old.bw = 0; old.bh = 0;
        old.barx = 1e9; old.bary = 1e9; old.barw = 0;
        old.sx0 = 1e9; old.sy0 = 1e9; old.sw0 = 0;
        old.x1 = 1e9; old.y1 = 1e9;
        old.vis = null; old.boxOn = null; old.txtOn = null; old.trOn = null;
      }
    }
    const st = ESP.st[key] || (ESP.st[key] = { key: key, bx: 1e9, by: 1e9, bw: 0, bh: 0,
      barx: 1e9, bary: 1e9, barw: 0, sx0: 1e9, sy0: 1e9, sw0: 0, sx1: 1e9, sw1: 0, sx2: 1e9, sw2: 0,
      vis: null, x1: 0, y1: 0, boxOn: null, txtOn: null, trOn: null });
    const vis = ESP.enabled && !!p && p.onScreen;
    if (!vis) {
      if (st.vis !== false) {
        try { l.setHidden_(true); } catch (e) {}
        hideTexts(to, st); traceSetVisible(tr, false, st);
        st.vis = false; st.boxOn = null; st.txtOn = null; st.trOn = null;
      }
      continue;
    }
    st.vis = true;
    if (!isFinite(p.x) || !isFinite(p.y) || !isFinite(p.w) || !isFinite(p.h)) {
      try { l.setHidden_(true); } catch (e) {}
      hideTexts(to, st); traceSetVisible(tr, false, st);
      st.boxOn = null; st.txtOn = null; st.trOn = null;
      continue;
    }
    const boxOn = !!ESP.showBox;
    if (st.boxOn !== boxOn) {
      try { l.setHidden_(!boxOn); st.boxOn = boxOn; } catch (e) { itemErr('boxvis', e); }
    }
    try { if (boxOn) setBoxIfChanged(l, st, p); } catch (e) { itemErr('box', e); }
    const txtOn = !!(ESP.showName || ESP.showHp || ESP.showDist);
    try { if (to) { if (txtOn) updateTexts(to, st, p); else hideTexts(to, st); } } catch (e) { itemErr('text', e); }
    try {
      if (tr) {
        const trOn = !!ESP.showTrace;
        traceSetVisible(tr, trOn, st);
        if (trOn) setTrace(tr, st, ox, oy, p.x, p.y + p.h / 2);
      }
    } catch (e) { itemErr('trace', e); }
  }
}

function tick() {
  if (ESP._perfTimer) return;
  ESP._perfFallback = true;
  ESP._drawBusy = false;
  ESP._perfTimer = setInterval(function () {
    
    
    if (ESP._drawBusy) return;
    ESP._drawBusy = true;
    ObjC.schedule(ObjC.mainQueue, function () {
      try { draw(); }
      catch (e) { if (!ESP._drawErr) { ESP._drawErr = ('' + e).slice(0, 400); elog('draw err ' + e); } }
      finally { ESP._drawBusy = false; }
    });
  }, 16);
}

function shootScreen() {
  ObjC.schedule(ObjC.mainQueue, function () {
    try {
      var snap = ObjC.classes.UIScreen.mainScreen().snapshotViewAfterScreenUpdates_(true);
      var contents = snap.layer().contents();
      var img = ObjC.classes.UIImage.imageWithCGImage_(contents);
      var png = ObjC.classes.UIImagePNGRepresentation(img);
      var ok = png.writeToFile_atomically_(PROVIDER.DOC + '/shot.png', true, 4, NULL);
      send({ t: 'shot', ok: ok, len: png.length() });
    } catch (e) { send({ t: 'shot', err: String(e), stack: e.stack }); }
  });
}

function readTextFile(path) {
  try {
    const p = ObjC.classes.NSString.stringWithString_(path);
    const data = ObjC.classes.NSData.dataWithContentsOfFile_(p);
    if (!data || data.isNull()) return '';
    const s = ObjC.classes.NSString.alloc().initWithData_encoding_(data, 4);
    return s ? s.toString() : '';
  } catch (e) { elog('readTextFile err ' + e); return ''; }
}

function writeTextFile(path, text) {
  try {
    const s = ObjC.classes.NSString.stringWithString_(text);
    s.writeToFile_atomically_encoding_error_(path, true, 4, NULL);
  } catch (e) { elog('writeTextFile err ' + e); }
}

function pollCmd() {
  if (!ESP.cmdPath) {
    const fm = ObjC.classes.NSFileManager.defaultManager();
    for (const c of CMD_FILE_CANDIDATES) {
      if (fm.fileExistsAtPath_(c)) { ESP.cmdPath = c; break; }
    }
    if (!ESP.cmdPath) { setTimeout(pollCmd, 500); return; }
    elog('cmd file', ESP.cmdPath);
  }
  const s = readTextFile(ESP.cmdPath);
  if (s && s.length) {
    elog('cmd raw len=' + s.length + ' ' + JSON.stringify(s));
    applyCmd(s);
    writeTextFile(ESP.cmdPath, '');
  }
  setTimeout(pollCmd, 120);
}


function applyCmd(s) {
  s = ('' + s).trim();
  elog('cmd', s);
  const parts = s.split(/\s+/);
  const k = parts[0].toLowerCase();
  const rest = s.slice(k.length).trim();
  if (k === 'esp') ESP.enabled = parts[1] === 'on' || parts[1] === '1';
  else if (k === 'box') ESP.showBox = parts[1] === 'on' || parts[1] === '1';
  else if (k === 'trace') { ESP.showTrace = parts[1] === 'on' || parts[1] === '1'; }
  else if (k === 'counter') {
    ESP.showCounter = parts[1] === 'on' || parts[1] === '1';
    try { if (ESP.counter) { ESP.counter.setHidden_(!ESP.showCounter); ESP.counter.setAlpha_(ESP.showCounter ? 1 : 0); } } catch (e) {}
  }
  else if (k === 'name') ESP.showName = parts[1] === 'on' || parts[1] === '1';
  else if (k === 'hp') ESP.showHp = parts[1] === 'on' || parts[1] === '1';
  else if (k === 'dist') ESP.showDist = parts[1] === 'on' || parts[1] === '1';
  else if (k === 'players') {
    try { ESP.players = JSON.parse(parts.slice(1).join(' ')); } catch (e) { elog('players parse err'); }
  }
  else if (k === 'boxscale') { const v = parseFloat(parts[1]); if (isFinite(v)) ESP.boxScale = Math.max(0.2, Math.min(5, v)); }
  else if (k === 'charh') { const v = parseFloat(parts[1]); if (isFinite(v)) PROVIDER.charH = Math.max(0.2, Math.min(8, v)); }
  else if (k === 'color') {
    const key = parts[1], hex = (parts[2] || '').replace('#', '');
    if (ESP.colors[key] !== undefined && /^[0-9a-fA-F]{6}$/.test(hex)) { ESP.colors[key] = '#' + hex; applyColors(); try { applyBarStyle(); } catch (e) {} }
  }
  else if (k === 'barh') { const v = parseFloat(parts[1]); if (isFinite(v)) ESP.barH = Math.max(8, Math.min(30, v)); }
  else if (k === 'barfs') { const v = parseFloat(parts[1]); if (isFinite(v)) { ESP.barFS = Math.max(8, Math.min(16, v)); try { applyBarStyle(); } catch (e) {} } }
  else if (k === 'bara') { const v = parseFloat(parts[1]); if (isFinite(v)) { ESP.barA = Math.max(0.1, Math.min(1, v)); try { applyBarStyle(); } catch (e) {} } }
  else if (k === 'team') { ESP.teamMode = parts[1] || 'enemy'; }
  else if (k === 'framew') { const v = parseFloat(parts[1]); if (isFinite(v)) ESP.frameW = Math.max(0.5, Math.min(8, v)); try { applyColors(); } catch (e) {} }
  else if (k === 'tracew') { const v = parseFloat(parts[1]); if (isFinite(v)) ESP.traceW = Math.max(0.5, Math.min(8, v)); try { applyColors(); } catch (e) {} }
  else if (k === 'fovw') { const v = parseFloat(parts[1]); if (isFinite(v)) ESP.fovW = Math.max(0.5, Math.min(8, v)); try { applyColors(); } catch (e) {} }
  else if (k === 'linea') { const v = parseFloat(parts[1]); if (isFinite(v)) ESP.lineA = Math.max(0.05, Math.min(1, v)); try { applyColors(); } catch (e) {} }
  else if (k === 'boxfa') { const v = parseFloat(parts[1]); if (isFinite(v)) ESP.boxfillA = Math.max(0.02, Math.min(1, v)); try { applyColors(); } catch (e) {} }
  else if (k === 'dmode') { const v = parseInt(parts[1]); if (isFinite(v)) ESP.dmask = Math.max(0, Math.min(3, v)); }
  else if (k === 'fovring') { ESP.showFov = parts[1] === 'on' || parts[1] === '1'; }
  else if (k === 'aim') { PROVIDER.aim.on = parts[1] === 'on' || parts[1] === '1'; refreshAimButton(); }
  else if (k === 'fullscreen' || k === 'full' || k === 'fs') {
    try { elog('fullscreen -> ' + fullscreenApply(parts[1] || 'wide')); }
    catch (e) { elog('fullscreen err ' + e); }
  }
  else if (k === 'fov') { const v = parseFloat(parts[1]); if (isFinite(v)) PROVIDER.aim.fov = Math.max(1, Math.min(180, v)); }
  else if (k === 'aimspeed') { const v = parseFloat(parts[1]); if (isFinite(v)) PROVIDER.aim.speed = Math.max(0.05, Math.min(1, v)); }
  else if (k === 'aimpart') { if (['head', 'neck', 'body'].indexOf(parts[1]) >= 0) PROVIDER.aim.part = parts[1]; }
  else if (k === 'aimtarget') { if (['nearest', 'cross', 'lowhp'].indexOf(parts[1]) >= 0) PROVIDER.aim.target = parts[1]; }
  else if (k === 'aimwhen') { if (['always', 'dist', 'hp'].indexOf(parts[1]) >= 0) PROVIDER.aim.when = parts[1]; }
  else if (k === 'aidist') { const v = parseFloat(parts[1]); if (isFinite(v)) PROVIDER.aim.dist = Math.max(1, Math.min(500, v)); }
  else if (k === 'ahp') { const v = parseFloat(parts[1]); if (isFinite(v)) PROVIDER.aim.hp = Math.max(0, Math.min(200, v)); }
  else if (k === 'norecoil') { PROVIDER.guns.norecoil = parts[1] === 'on' || parts[1] === '1'; }
  else if (k === 'nospread') { PROVIDER.guns.nospread = parts[1] === 'on' || parts[1] === '1'; }
  else if (k === 'fastreload') { PROVIDER.guns.fastreload = parts[1] === 'on' || parts[1] === '1'; }
  else if (k === 'headshot') { const v = parseFloat(parts[1]); if (isFinite(v)) PROVIDER.guns.headshot = Math.max(0, Math.min(10, v)); }
  else if (k === 'dmgon') { PROVIDER.guns.dmgon = parts[1] === 'on' || parts[1] === '1'; try { setDmg(PROVIDER.guns.dmgon); } catch (e) {} }
  else if (k === 'psize') { const v = parseFloat(parts[1]); if (isFinite(v)) PROVIDER.guns.size = Math.max(0.2, Math.min(10, v)); }
  else if (k === 'psizeon') { PROVIDER.guns.psizeon = parts[1] === 'on' || parts[1] === '1'; }
  else if (k === 'speedon') { PROVIDER.speed.on = parts[1] === 'on' || parts[1] === '1'; }
  else if (k === 'speedmult') { const v = parseFloat(parts[1]); if (isFinite(v)) PROVIDER.speed.mult = Math.max(1, Math.min(8, v)); }
  else if (k === 'atk') { PROVIDER.guns.atk = parts[1] === 'on' || parts[1] === '1'; }
  else if (k === 'friendlyfire' || k === 'friendlyFire') { PROVIDER.guns.friendlyFire = parts[1] === 'on' || parts[1] === '1'; }
  else if (k === 'rename') {
    const mode = parts[2] == null ? null : parseInt(parts[2], 10);
    const r = renameByHex(parts[1] || '', isFinite(mode) ? mode : null);
    elog('rename ' + JSON.stringify(r));
  }
  else if (k === 'respawn') { PROVIDER.guns.respawn = parts[1] === 'on' || parts[1] === '1'; }
  else if (k === 'hole') { PROVIDER.guns.hole = parts[1] === 'on' || parts[1] === '1'; }
  else if (k === 'milkflash') { PROVIDER.guns.milkflash = parts[1] === 'on' || parts[1] === '1'; }
  else if (k === 'milkfire') { try { fireMilkNow(); } catch (e) { elog('milkfire err ' + e); } }
  else if (k === 'holed') { const v = parseFloat(parts[1]); if (isFinite(v)) PROVIDER.guns.holed = Math.max(0.3, Math.min(20, v)); }
  else if (k === 'reloadrate') { const v = parseFloat(parts[1]); if (isFinite(v)) PROVIDER.guns.reloadrate = Math.max(1, Math.min(10000, v)); }
  else if (k === 'atkdist') { const v = parseFloat(parts[1]); if (isFinite(v)) PROVIDER.guns.atkdist = Math.max(1, Math.min(500, v)); }
  else if (k === 'aifreeze') { PROVIDER.guns.aifreeze = parts[1] === 'on' || parts[1] === '1'; }
  else if (k === 'fadeenemy') { PROVIDER.guns.fadeenemy = parts[1] === 'on' || parts[1] === '1'; }
  else if (k === 'fadealpha') { const v = parseFloat(parts[1]); if (isFinite(v)) PROVIDER.guns.fadealpha = Math.max(0, Math.min(1, v)); }
  else if (k === 'bodyshoton') { PROVIDER.guns.bodyshoton = parts[1] === 'on' || parts[1] === '1'; }
  else if (k === 'bodyshot') { const v = parseFloat(parts[1]); if (isFinite(v)) PROVIDER.guns.bodyshot = Math.max(0, Math.min(10, v)); }
  else if (k === 'skilldmgon') { PROVIDER.guns.skilldmgon = parts[1] === 'on' || parts[1] === '1'; }
  else if (k === 'skilldmg') { const v = parseFloat(parts[1]); if (isFinite(v)) PROVIDER.guns.skilldmg = Math.max(0, Math.min(20, v)); }
  else if (k === 'freebuy') { PROVIDER.guns.freebuy = parts[1] === 'on' || parts[1] === '1'; }
  else if (k === 'freeunlock') { PROVIDER.guns.freeunlock = parts[1] === 'on' || parts[1] === '1'; }
  else if (k === 'automatch') { PROVIDER.guns.automatch = parts[1] === 'on' || parts[1] === '1'; }
  else if (k === 'infinitejump') { setInfiniteJump(parts[1] === 'on' || parts[1] === '1'); }
  else if (k === 'bottleauto') { PROVIDER.guns.bottleauto = parts[1] === 'on' || parts[1] === '1'; }
  else if (k === 'kickslot') { const v = parseInt(parts[1]); if (isFinite(v)) PROVIDER.guns.kickSlot = Math.max(0, Math.min(15, v)); }
  else if (k === 'knockforce') { const v = parseFloat(parts[1]); if (isFinite(v)) PROVIDER.guns.knockforce = Math.max(0, Math.min(100, v)); }
  else if (k === 'kicknow') { try { firePacket('kickslot'); } catch (e) { elog('kick err ' + e); } }
  else if (k === 'kbtntarget') {
    const m = parts[1] || 'near';
    if (m === 'near' || m === 'all') ESP.kbtnTarget = m;
  }
  else if (k === 'packettarget') {
    const m = parts[1] || 'self';
    if (['self', 'lock', 'near', 'seq', 'all'].indexOf(m) >= 0) PROVIDER.packetTarget.mode = m;
  }
  else if (k === 'packetseq') {
    const v = parseInt(parts[1]);
    if (isFinite(v)) PROVIDER.packetTarget.seq = (v >>> 0);
  }
  else if (k === 'unlockclass') {
    const v = parseInt(parts[1]);
    if (isFinite(v)) PROVIDER.unlockClass = Math.max(1, Math.min(255, v));
  }
  else if (k === 'adsreward') {
    const idx = parseInt(parts[1], 10);
    if (isFinite(idx)) PROVIDER.adIndex = idx & 0xff;
    try { firePacket(k); } catch (e) { elog(k + ' err ' + e); }
  }
  else if (k === 'joinmatch' || k === 'matchready' || k === 'leavematch' || k === 'exitgame' ||
           k === 'throwgrenade' || k === 'totembuff' || k === 'totemclear' ||
           k === 'electric' || k === 'khaos' || k === 'octobber' || k === 'explosion' ||
           k === 'bottlefire' || k === 'knockback' ||
           k === 'inviteuser' || k === 'followtown' || k === 'inviteteam' ||
           k === 'healsnail' || k === 'hitsnail' || k === 'hitdevil' ||
           k === 'totemspawn' || k === 'falltown' ||
           k === 'classreward' || k === 'bonuscostume' || k === 'passtier' ||
           k === 'customtown' || k === 'locktarget' || k === 'clearlock' ||
           k === 'jump' || k === 'syncmove' || k === 'syncjump' || k === 'instantrespawn' ||
           k === 'callthrow' || k === 'clancreate' ||
           k === 'rawfloat' || k === 'rawstring' || k === 'kickall' ||
           k === 'claimall' || k === 'spamkit' || k === 'unlockall') {
    try { firePacket(k); } catch (e) { elog(k + ' err ' + e); }
  }
  else if (k === 'dumpptr') { try { providerDumpPtrs(); } catch (e) { elog('dumpptr err ' + e); } }
  else if (k === 'dumpfields') { try { providerDumpFields(); } catch (e) { elog('dumpfields err ' + e); } }
  else if (k === 'shot') { try { shootScreen(); } catch (e) { elog('shot err ' + e); } }
  else if (k === 'tp') {
    const x = parseFloat(parts[1]), y = parseFloat(parts[2]), z = parseFloat(parts[3]);
    const s = (typeof liveSelf === 'function' && liveSelf(true)) || localChar();
    if (isFinite(x) && isFinite(y) && isFinite(z) && s && !s.isNull()) {
      try {
        s.add(OFFSETS.user.worldX).writeFloat(x);
        s.add(OFFSETS.user.worldY).writeFloat(y);
        s.add(OFFSETS.user.worldZ).writeFloat(z);
        elog('tp ' + x + ' ' + y + ' ' + z + ' self=' + s);
      } catch (e) { elog('tp err ' + e); }
    } else elog('tp reject: no live self');
  }
  else if (k === 'tpnearest') { try { teleportNearest(); } catch (e) { elog('tpnearest err ' + e); } }
  else if (k === 'tpbtn') {
    const on = parts[1] === 'on' || parts[1] === '1';
    ESP.tpVisible = on;
    try { if (ESP.tpBtn) ESP.tpBtn.setHidden_(!on); } catch (e) {}
  }
  else if (k === 'kbtn') {
    const on = parts[1] === 'on' || parts[1] === '1';
    ESP.kbVisible = on;
    try { if (ESP.kbBtn) ESP.kbBtn.setHidden_(!on); } catch (e) {}
  }
}

function espMain() {
  try { startEspProvider(); } catch (e) { elog('provider start err ' + e); }
  setupOverlay();
  pollCmd();
  elog('esp ready');
}
setTimeout(espMain, 12000);
