// A small stand-in for SpringBoard for the tests: objects keep what setters give them, and
// a message an object does not know throws, as it does on a phone - so a tweak that calls
// something without checking fails the test instead of passing it. (The idea is from
// jond-ie's tests/fake.js, GPL-3.0; this is an independent, smaller one.)
// Tests check the logic only, not whether a tweak works on iOS.
"use strict";
const assert = require("assert");

// One fake object: `known` maps the messages it answers to functions; `setX:` stores, `x`
// reads back; anything else throws, the way SpringBoard throws on an unknown selector.
function fakeObj(kind, known) {
  known = known || {};
  const state = {};
  const sendSel = (sel, args) => {
    if (sel in known) return known[sel].apply(self, args);
    if (sel === "respondsToSelector:") return (args[0] in known) || (args[0] in state) || /^set([A-Z])(\w*):$/.test(args[0]);
    const m = /^set([A-Z])(\w*):$/.exec(sel);
    if (m) { state[m[1].toLowerCase() + m[2]] = args[0]; return undefined; }
    if (!sel.includes(":") && sel in state) return state[sel];
    throw new Error(kind + " does not respond to " + sel);
  };
  const self = { kind };
  return new Proxy(self, {
    get(t, k) {
      if (k === "call") return (sel, ...a) => sendSel(String(sel), a);
      if (k === "kind") return t.kind;
      if (typeof k !== "string") return undefined;
      return (...a) => sendSel(k, a);
    },
  });
}

// The environment one tweak runs in, plus the handles the tests use to drive it.
function fakeEnv(opts) {
  opts = opts || {};
  const env = {
    logs: [], hooks: {}, timers: [], switches: [], sent: [],
    prefs: Object.assign({}, opts.prefs),
    device: Object.assign({ model: "iPhone19,4", system: "27.2.1", width: 800, height: 600, scale: 3, duo: true }, opts.device),
    winBounds: opts.winBounds || [0, 0, 800, 600],     // the watched window's bounds, mutable
    mainBounds: opts.mainBounds || [0, 0, 800, 600],   // UIScreen.mainScreen's bounds, mutable
    registry: opts.registry, classes: opts.classes || {},
  };
  // The default world: one status-cluster view in a window, as on a home screen.
  if (!env.registry) {
    const win = fakeObj("UIWindow", { bounds: () => env.winBounds, isHidden: () => false });
    const view = fakeObj("UIView", { window: () => win, isHidden: () => false });
    env.registry = { STUIStatusBarForegroundView: [view] };
  }
  // The classes CloseLock asks for. A test can replace any of them through opts.classes.
  const app = fakeObj("UIApplication", {
    _simulateLockButtonPress: () => env.sent.push("_simulateLockButtonPress"),
    connectedScenes: () => env.classes.__scenes ? env.classes.__scenes : [],
    windowSceneManager: () => env.classes.__sceneManager || null,
  });
  const screen = fakeObj("UIScreen", { bounds: () => env.mainBounds });
  const defaultClasses = {
    UIApplication: { inst: {}, cls: fakeObj("class UIApplication", { sharedApplication: () => app }) },
    UIScreen: { inst: { bounds: true }, cls: fakeObj("class UIScreen", { screens: () => env.classes.__screens || [screen], mainScreen: () => screen }) },
    SpringBoard: { inst: { "frontDisplayDidChange:": true }, cls: fakeObj("class SpringBoard", {}) },
    UIDevice: { inst: {}, cls: fakeObj("class UIDevice", { currentDevice: () => env.classes.__device || fakeObj("UIDevice", {}) }) },
    // 1.5's PiP scan reads this window list; a test fills __pipWindows with the windows it wants.
    UIWindow: { inst: {}, cls: fakeObj("class UIWindow", { "allWindowsIncludingInternalWindows:onlyVisibleWindows:": () => env.classes.__pipWindows || [] }) },
  };
  for (const name of Object.keys(defaultClasses)) if (!env.classes[name]) env.classes[name] = defaultClasses[name];
  env.app = app; env.screen = screen;

  const g = {};
  g.cls = name => (env.classes[name] ? env.classes[name].cls : null);
  g.hook = (cname, sel, fn) => {
    const c = env.classes[cname];
    if (!c || !(sel in c.inst)) { env.logs.push("[fake] hook refused: " + cname + " " + sel); return false; }
    (env.hooks[cname + " " + sel] = env.hooks[cname + " " + sel] || []).push(fn);
    return true;
  };
  g.views = name => (env.registry[name] || []).slice();
  g.after = (sec, fn) => { env.timers.push({ after: sec, fn }); };
  g.every = (sec, fn) => {
    const t = { every: sec, fn, stopped: false };
    env.timers.push(t);
    return () => { t.stopped = true; };
  };
  g.pref = key => env.prefs[key];
  g.onPrefs = () => {};
  g.onSwitch = fn => env.switches.push(fn);
  g.whenGone = () => {};
  g.log = (...a) => env.logs.push(a.map(x => (typeof x === "string" ? x : (x && x.kind ? "<" + x.kind + ">" : JSON.stringify(x)))).join(" "));
  env.g = g;

  // Drives.
  env.text = () => env.logs.join("\n");
  env.fireEvery = () => { for (const t of env.timers.slice()) if (t.every && !t.stopped) t.fn(); };
  env.runAfters = () => { for (;;) { const due = env.timers.filter(t => t.after !== undefined); if (!due.length) return; for (const t of due) { env.timers.splice(env.timers.indexOf(t), 1); t.fn(); } } };
  env.fireHook = (cname, sel, ...args) => {
    const fns = env.hooks[cname + " " + sel] || [];
    assert(fns.length, "nothing hooked " + cname + " " + sel);
    for (const fn of fns) fn(fakeObj(cname), () => {}, ...args);
  };
  env.fireSwitch = on => { for (const fn of env.switches) fn(on); };
  env.locked = () => env.sent.filter(s => s === "_simulateLockButtonPress").length;
  return env;
}

module.exports = { fakeEnv, fakeObj, assert };

// Runs a built package's script (the one the device would get) in the fake world.
function runTweak(env, pkg) {
  const fn = new Function("cls", "hook", "views", "after", "every", "pref", "onPrefs", "onSwitch", "whenGone", "log", "device",
    pkg.script + "\n//# sourceURL=" + pkg.id + ".js");
  const g = env.g;
  fn(g.cls, g.hook, g.views, g.after, g.every, g.pref, g.onPrefs, g.onSwitch, g.whenGone, g.log, env.device);
  return env;
}

// The CloseLock package as built: defaults from package.json merged over what a test sets.
// The file comes from repo.json - the site's own index - so tests never pick up a stale
// package left over from an earlier build.
function closelockEnv(over) {
  const fs = require("fs"), path = require("path");
  const root = path.join(__dirname, "..");
  const repo = JSON.parse(fs.readFileSync(path.join(root, "repo.json"), "utf8"));
  const entry = (repo.packages || []).find(p => p.id === "com.tweakkinn.closelock");
  assert(entry, "no CloseLock in repo.json - run ./build.sh first");
  const pkg = JSON.parse(fs.readFileSync(path.join(root, entry.file), "utf8"));
  const prefs = {};
  for (const r of pkg.prefs || []) if (r.key !== undefined && r.default !== undefined) prefs[r.key] = r.default;
  over = over || {};
  over.prefs = Object.assign(prefs, over.prefs);
  return runTweak(fakeEnv(over), pkg);
}

module.exports.runTweak = runTweak;
module.exports.closelockEnv = closelockEnv;
