// CloseLock's logic tests, run against the built package (what the device would get).
// Usage: node tests/CloseLock.test.js   (after ./build.sh)
"use strict";
const { fakeObj, assert, closelockEnv } = require("./fake.js");

function home(env) { env.fireHook("SpringBoard", "frontDisplayDidChange:", null); }
function appInFront(env, id) { env.fireHook("SpringBoard", "frontDisplayDidChange:", fakeObj("SBApplication", { bundleIdentifier: () => id })); }
function fold(env) { env.winBounds = [0, 0, 400, 800]; env.fireEvery(); }    // the cover display: far less area
function unfold(env) { env.winBounds = [0, 0, 800, 600]; env.fireEvery(); }

let passed = 0;
function test(name, fn) { fn(); passed++; console.log("ok -", name); }

test("a non-Duo device is left alone", () => {
  const env = closelockEnv({ device: { duo: false } });
  assert(env.text().includes("is not an iPhone Duo"));
  assert.strictEqual(env.timers.length, 0);
});

test("folded on the home screen: locks once", () => {
  const env = closelockEnv();
  env.fireEvery();                       // the baseline sighting
  home(env);
  fold(env);
  env.runAfters();
  assert.strictEqual(env.locked(), 1);
  assert(env.text().includes("folded on the home screen - locking"));
});

test("folded with an app in front: does not lock", () => {
  const env = closelockEnv();
  env.fireEvery();
  appInFront(env, "com.apple.mobilesafari");
  fold(env);
  env.runAfters();
  assert.strictEqual(env.locked(), 0);
  assert(env.text().includes("com.apple.mobilesafari is in front - not locking"));
});

test("reopened while the lock waits: the lock is cancelled", () => {
  const env = closelockEnv();
  env.fireEvery();
  home(env);
  fold(env);                             // the lock waits
  unfold(env);                           // reopened before it fires
  env.runAfters();
  assert.strictEqual(env.locked(), 0);
  assert(env.text().includes("unfolded"));
});

test("folded while the app in front is unknown: does not lock", () => {
  const env = closelockEnv();
  env.fireEvery();
  fold(env);                             // frontDisplayDidChange: has not come yet
  env.runAfters();
  assert.strictEqual(env.locked(), 0);
  assert(env.text().includes("not known - not locking"));
});

test("a rotation keeps the area: not a fold", () => {
  const env = closelockEnv();
  env.fireEvery();
  env.winBounds = [0, 0, 600, 800];      // the same area, turned
  env.fireEvery();
  env.runAfters();
  assert.strictEqual(env.locked(), 0);
  assert(env.text().includes("800 x 600 -> 600 x 800"));
});

test("the Duo's real screens: 951 x 669 open, 466 x 678 cover", () => {
  const env = closelockEnv({ winBounds: [0, 0, 951, 669], mainBounds: [0, 0, 951, 669] });
  env.fireEvery();                       // the baseline on the inner display
  home(env);
  env.winBounds = [0, 0, 466, 678];      // folded to the cover
  env.fireEvery();
  env.runAfters();
  assert.strictEqual(env.locked(), 1);
  assert(env.text().includes("951 x 669 -> 466 x 678"));
  env.winBounds = [0, 0, 951, 669];      // open again
  env.fireEvery();
  assert(env.text().includes("unfolded"));
});

test("switched off while the lock waits: nothing fires, the watch stops", () => {
  const env = closelockEnv();
  env.fireEvery();
  home(env);
  fold(env);
  env.fireSwitch(false);
  env.runAfters();
  assert.strictEqual(env.locked(), 0);
  const before = env.text();
  env.winBounds = [0, 0, 800, 600];
  env.fireEvery();
  assert.strictEqual(env.text(), before);     // the watch is stopped: no line at all
});

test("switched on again: what was learned while off is forgotten", () => {
  const env = closelockEnv();
  env.fireEvery();
  appInFront(env, "com.apple.mobilesafari");
  env.fireSwitch(false);
  env.fireSwitch(true);
  env.fireEvery();                       // a new baseline
  fold(env);
  env.runAfters();
  assert.strictEqual(env.locked(), 0);
  assert(env.text().includes("not known - not locking"));    // Safari was forgotten
});

test("the probe report says what the device has", () => {
  const env = closelockEnv();
  const t = env.text();
  assert(t.includes("probe: screens:"));
  assert(t.includes("UIHinge: no such class"));
  assert(t.includes("_simulateLockButtonPress: yes"));
  assert(t.includes("STUIStatusBarForegroundView=1"));
});

test("the probe report lists a hinge API when there is one", () => {
  const env = closelockEnv({ classes: { UIHinge: { inst: {}, cls: fakeObj("class UIHinge", { currentHinge: () => null }) } } });
  assert(env.text().includes("UIHinge class methods: currentHinge"));
});

test("the delay setting is honoured", () => {
  const env = closelockEnv({ prefs: { delay: 0 } });
  env.fireEvery();
  home(env);
  fold(env);
  const waits = env.timers.filter(t => t.after !== undefined).map(t => t.after);
  assert.strictEqual(waits.length, 1);
  assert.strictEqual(waits[0], 0.05);          // a zero delay falls back to a tick
});

test("no views yet: the watch finds them when they appear", () => {
  const env = closelockEnv({ registry: {} });
  env.fireEvery();                       // nothing to watch, and no crash
  const win = fakeObj("UIWindow", { bounds: () => env.winBounds });
  env.registry["SBRootFolderView"] = [fakeObj("UIView", { window: () => win })];
  env.fireEvery();                       // the baseline through the fallback view
  home(env);
  fold(env);
  env.runAfters();
  assert.strictEqual(env.locked(), 1);
});

test("a hidden window is not the active screen: the watch takes the visible one", () => {
  // The freeze of 1.0: it kept the first view's window even when that window was the other
  // display's, asleep, so the size stopped changing and a fold went unseen. The watch now skips
  // a hidden window and takes one that is up.
  let shown = [0, 0, 951, 669];                        // the inner display, up
  const down = fakeObj("UIWindow", { bounds: () => [0, 0, 466, 678], isHidden: () => true });
  const up = fakeObj("UIWindow", { bounds: () => shown, isHidden: () => false });
  const env = closelockEnv({
    registry: {
      STUIStatusBarForegroundView: [
        fakeObj("UIView", { window: () => down }),     // first in the list, but its window is down
        fakeObj("UIView", { window: () => up }),
      ],
    },
  });
  env.fireEvery();                                     // the baseline is the visible window's size
  assert(env.text().includes("watch: 951 x 669"));
  home(env);
  shown = [0, 0, 466, 678];                            // folded to the cover
  env.fireEvery();
  env.runAfters();
  assert.strictEqual(env.locked(), 1);
  assert(env.text().includes("951 x 669 -> 466 x 678"));
});

test("no watched window up: the log says so once instead of staying quiet", () => {
  const env = closelockEnv({ registry: {} });          // nothing to watch at all
  for (let i = 0; i < 5; i++) env.fireEvery();
  const line = "no watched window is up";
  assert.strictEqual(env.text().split(line).length - 1, 1);   // said once, at the fifth check
  env.fireEvery();
  assert.strictEqual(env.text().split(line).length - 1, 1);   // and not again while it stays so
});

// The scene route, as jinsb's own Duo tweaks ask it: the app's window scene manager answers
// with the display in use, whose screen is the fold signal. A test drives it by moving the
// scene's screen bounds.
function sceneEnv(bounds) {
  const state = { bounds: bounds || [0, 0, 951, 669] };
  const scene = fakeObj("UIWindowScene", { screen: () => fakeObj("UIScreen", { bounds: () => state.bounds }) });
  const mgr = fakeObj("UIWindowSceneManager", { activeDisplayWindowScene: () => scene });
  const env = closelockEnv({ classes: { __sceneManager: mgr } });
  return { env, state };
}

test("the scene route: the watch takes the scene, not the windows", () => {
  const { env, state } = sceneEnv([0, 0, 466, 678]);      // folded at injection, as the failed starts were
  env.winBounds = [0, 0, 800, 600];                        // the windows say something else; they are not asked
  env.fireEvery();
  assert(env.text().includes("watch: 466 x 678"));         // the scene's size, not the window's
  state.bounds = [0, 0, 951, 669];                         // opened
  env.fireEvery();
  assert(env.text().includes("466 x 678 -> 951 x 669"));   // the opening, seen from the closed start
  assert(env.text().includes("unfolded"));
});

test("the scene route: folded on the home screen, it locks", () => {
  const { env, state } = sceneEnv([0, 0, 951, 669]);      // open at injection
  env.fireEvery();                                          // the baseline
  home(env);
  state.bounds = [0, 0, 466, 678];                          // folded to the cover
  env.fireEvery();
  env.runAfters();
  assert.strictEqual(env.locked(), 1);
  assert(env.text().includes("951 x 669 -> 466 x 678"));
});

test("the scene route gives nothing: the windows are not searched instead", () => {
  // Mixing the two signals would feed the watch the window list's order race again: a scene
  // that gives nothing is a check without a signal, and the log says so once.
  const mgr = fakeObj("UIWindowSceneManager", { activeDisplayWindowScene: () => null });
  const env = closelockEnv({ classes: { __sceneManager: mgr } });
  for (let i = 0; i < 5; i++) env.fireEvery();
  const line = "the scene route gave no screen bounds";
  assert.strictEqual(env.text().split(line).length - 1, 1);   // said once, at the fifth check
  env.winBounds = [0, 0, 466, 678];                           // the windows move - nothing hears it
  home(env);
  env.fireEvery();
  env.runAfters();
  assert.strictEqual(env.locked(), 0);
  assert.strictEqual(env.text().split("->").length - 1, 0);   // no transition of any size reached the watch
});

test("the log says which route the watch uses", () => {
  assert(closelockEnv().text().includes("no scene route - the window scan instead"));
  assert(sceneEnv().env.text().includes("the scene route - the display in use"));
});

// The PiP world (1.5): the window list answers with these windows, each naming its own
// class - pipWindows() keeps the visible ones whose class name says PiP.
function pipEnv(names, prefs) {
  const wins = names.map(n => fakeObj("FakeWindow", { class: () => n, isHidden: () => false }));
  return closelockEnv({ classes: { __pipWindows: wins }, prefs });
}

test("pipLock on (the default): a fold with PiP up locks, as v1.4 did", () => {
  const env = pipEnv(["PIPPreviewController"]);
  env.fireEvery();
  home(env);
  fold(env);
  env.runAfters();
  assert.strictEqual(env.locked(), 1);
  assert(env.text().includes("folded on the home screen - locking"));
});

test("pipLock off: the PiP video counts as an app in front - no lock", () => {
  const env = pipEnv(["PIPPreviewController"], { pipLock: false });
  env.fireEvery();
  home(env);
  fold(env);
  env.runAfters();
  assert.strictEqual(env.locked(), 0);
  assert(env.text().includes("PiP is up (PIPPreviewController) - not locking"));
});

test("pipLock off, no PiP window: the fold locks as before", () => {
  const env = pipEnv([], { pipLock: false });
  env.fireEvery();
  home(env);
  fold(env);
  env.runAfters();
  assert.strictEqual(env.locked(), 1);
});

test("a hidden PiP window does not count", () => {
  const env = closelockEnv({
    classes: { __pipWindows: [fakeObj("FakeWindow", { class: () => "PIPPreviewController", isHidden: () => true })] },
    prefs: { pipLock: false },
  });
  env.fireEvery();
  home(env);
  fold(env);
  env.runAfters();
  assert.strictEqual(env.locked(), 1);
});

test("the probe report says the PiP state", () => {
  const off = pipEnv(["PIPPreviewController"], { pipLock: false });
  assert(off.text().includes("probe: PiP windows: PIPPreviewController"));
  assert(off.text().includes("pipLock: off"));
  const on = pipEnv([], { pipLock: true });
  assert(on.text().includes("probe: PiP windows: none"));
  assert(on.text().includes("pipLock: on"));
});

console.log(passed + " tests passed");
