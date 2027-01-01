// CloseLock - locks the iPhone Duo when it is folded closed, unless an app is in front.
//
// It does what the "Lock On Close when no app is open" Shortcuts automation does: fold
// the Duo on the home screen and the screen locks; fold it with an app open and the app
// carries on to the cover display. No Shortcuts needed - but on iOS 27.3 and later the
// system Close to Lock setting (which locks on every fold, app or no app) should stay
// off, or it overrides this.
//
// 1.0 watches the size of the active screen - the fold signal a Duo's own log confirmed.
// A log from a real Duo (jinsb 2.0, jinsb's built-in Duo tweaks running) shows what a
// fold moves: Cylinder sees a "466 pt wide home screen" folded and a "951 pt wide home
// screen" open; DuoMirror calls the cover screen "466 x 678", and MilkyWay and Dock5
// see "951 x 669" open. A fold keeps about half the window's area, an opening doubles
// it, a rotation keeps it all - which is why the watch is on area, not on either size.
//
// jinsb scripts cannot observe a hinge notification and SpringBoard's hinge internals are
// not published, so polling is the route jinsb's own Duo tweaks take (Dock5 and DuoMirror
// poll too - "SpringBoard hands out new layouts now and then"). Alongside it:
//   - the app in front follows SpringBoard's frontDisplayDidChange:, the message Triggr
//     Lite uses for the same purpose (it fired on this device - Triggr Lite's log);
//   - the lock is UIApplication's _simulateLockButtonPress, Triggr Lite's Lock action,
//     tested on iOS 27 hardware;
//   - and the startup probe report (a switch, on by default) still lists the screens,
//     the views and the hinge-like selectors the device has, in case a cleaner hinge
//     signal turns up later.
//
// 1.1 fixes a watch that froze. 1.0 kept one view and its window and searched again only
// when that window went away; after a run of app switches the window it held went stale, so
// the size stopped changing as far as the watch was concerned and a fold was not seen (the
// log simply went quiet). The watch now looks for the active screen's window afresh at every
// check and takes the first watched view whose window is up - not hidden - trying every view
// of each class, and it says so in the log when no watched window is up at all.
//
// 1.3 goes back to v1.1. The v1.2.x line added post() announcements, a start-up lookup of
// the app in front and diagnostic heartbeats; the device's log gave no reason for any of
// them to stay, and the log owner asked for the version that worked back. So v1.3 is v1.1's
// code exactly. The number is newer than v1.2.3 because jinsb only installs a version
// newer than the one the device already has, and the device has 1.2.3.
//
// 1.4 fixes the watch from a closed start, with the signal jinsb's own Duo tweaks use. The
// v1.2.x logs showed what the window watch got wrong: a window on the display that is not in
// use stays up - not hidden - at its own size (open, the cover's windows were "466 x 678 up"
// beside the inner display's "951 x 669"), and the view list's order changes as views come
// and go (the status views counted 2 or 3 from one check to the next). So "the first window
// that is up" was a race on the list's order: open at injection and the inner window came
// first and the watch worked; closed at injection and the cover's window came first and
// stayed first when the phone opened, so the watch never saw the opening.
//
// The better route is MilkyWay's, from jinsb's own source: SpringBoard keeps a window scene
// per display and tracks the display in use (iOS 16 and later). The app's window scene
// manager answers activeDisplayWindowScene (then embeddedDisplayWindowScene), and the
// scene's screen gives the display in use's bounds - 466 x 678 folded, 951 x 669 or
// 669 x 951 open, a rotation keeping the area as before. While that route is there the watch
// trusts it alone - mixing it with the window scan would turn the order race back into
// false folds; when it is not there, the 1.1 window scan watches instead, and the log says
// which of the two is in use at the start.
// Fold the phone a few times with the log open and send the CloseLock lines.
//
// 1.5 adds the PiP setting. A picture-in-picture video floats over the home screen
// without changing the app in front, so frontDisplayDidChange: keeps reporting the home
// screen and a fold locked over the video (the 1.4 retest saw exactly this). The new
// setting says what that should do: on (the default, as v1.4 did) the fold still locks;
// off, a PiP video counts as an app in front and the fold leaves it be. Detection reads
// the window list - the same +[UIWindow allWindowsIncludingInternalWindows:
// onlyVisibleWindows:] that views() walks - for a visible window whose class name says
// PiP, and the probe report says what it finds.

const VERSION = "1.5";
const POLL = 0.4;              // seconds between checks of the screen size
// On the Duo's screens (466 x 678 cover, 951 x 669 inner) a fold keeps 49.7% of the area
// and an opening keeps 201%; the thresholds sit between those and 100% (a rotation).
const SHRUNK = 0.75;           // the active screen lost this much of its area: folded to the cover
const GREW = 1.33;             // ...or gained this much: unfolded to the inner display
// Views that outlive one screen; the fallback scan watches the first one whose window is up.
const WATCH = ["STUIStatusBarForegroundView", "SBRootFolderView", "SBFHomeGrabberView", "SBFloatingDockView"];

const sb = () => cls("UIApplication").sharedApplication();
const has = (obj, sel) => !!obj && !!obj.call("respondsToSelector:", sel);
const send = (obj, sel, ...args) => {
  if (!has(obj, sel)) { log("not available:", sel); return null; }
  return obj.call(sel, ...args);
};
// A SpringBoard array (or a JS one) as a JS array.
function arr(x) {
  if (!x) return [];
  if (Array.isArray(x)) return x;
  if (has(x, "count") && has(x, "objectAtIndex:")) {
    const out = [];
    for (let i = 0, n = x.count(); i < n; i++) out.push(x.call("objectAtIndex:", i));
    return out;
  }
  return [];
}

let on = true;
let frontApp;                   // undefined = not known yet, null = home screen, string = an app
let closed = false;             // the last fold event said "closed"
let gen = 0;                    // a pending lock stands only while this does not change
let lastSize = null;            // [x, y, w, h] at the last check, null until the first sighting
let nullStreak = 0;             // checks in a row without a watched window up, for the log
let sceneOK = false;            // the scene route is there: the watch trusts the scene alone
let lastMain = null;            // UIScreen.mainScreen's bounds, for the probe log
let stopPoll = null;

const fmt = b => (b && b.length >= 4 ? Math.round(b[2]) + " x " + Math.round(b[3]) : "-");
const area = b => b[2] * b[3];
function same(a, b) { return !!a && !!b && a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3]; }

function noteFront(id) {
  if (id === frontApp) return;
  frontApp = id;
  log("front:", id || "home screen");
}

// The display in use, the way jinsb's own Duo tweaks find it (MilkyWay's
// MWPassthroughWindow.activeWindowScene, in jinsb's source): SpringBoard keeps a window scene
// per display and tracks the one in use since iOS 16. The app's window scene manager is asked
// first, then the app itself - this device's probe showed the app answering the same two
// selectors. The scene's screen is the display in use; its bounds are the fold signal.
function activeSceneBounds() {
  const app = sb();
  const mgr = has(app, "windowSceneManager") ? app.call("windowSceneManager") : null;
  const sels = ["activeDisplayWindowScene", "embeddedDisplayWindowScene"];
  for (const obj of [mgr, app]) {
    for (const sel of sels) {
      if (!has(obj, sel)) continue;
      const scene = obj.call(sel);
      if (!scene || !has(scene, "screen")) continue;
      const scr = scene.call("screen");
      const b = scr && has(scr, "bounds") ? scr.call("bounds") : null;
      if (b && b.length >= 4 && b[2] > 0 && b[3] > 0) return b;
    }
  }
  return null;
}
// Whether that route is there at all - the selectors, not today's answer. The watch needs to
// know because it must not mix the two signals: a scene that gives nothing for a moment is a
// check without a signal, while falling back to the window scan for it would feed the watch
// the view list's order race again.
function sceneRoute() {
  const app = sb();
  const mgr = has(app, "windowSceneManager") ? app.call("windowSceneManager") : null;
  const sels = ["activeDisplayWindowScene", "embeddedDisplayWindowScene"];
  return sels.some(sel => has(mgr, sel) || has(app, sel));
}

// PiP detection (1.5): a picture-in-picture window floats over the home screen without
// changing the app in front, so frontDisplayDidChange: cannot see it. The window list
// names its own class, so the scan looks for a visible window whose class name says PiP -
// the same list views() walks. Every step is guarded: a device without the selector gives
// "none", a window whose class cannot be read is skipped, and a window SpringBoard keeps
// out of sight is not up.
const PIP_NAME = /PIP|Picture/i;
function pipWindows() {
  const W = cls("UIWindow");
  if (!has(W, "allWindowsIncludingInternalWindows:onlyVisibleWindows:")) return [];
  const out = [];
  for (const w of arr(W.call("allWindowsIncludingInternalWindows:onlyVisibleWindows:", true, false))) {
    let name = "";
    try { name = String(w.class()); } catch (e) { continue; }
    if (!PIP_NAME.test(name)) continue;
    if (has(w, "isHidden") && w.isHidden()) continue;
    out.push(name);
  }
  return out;
}

// The fallback watch (1.1): the bounds of the first watched view whose window is up, looked
// for afresh at every check. 1.0 kept one view and only searched again when its window went
// away; after a run of app switches the window it held went stale and folds stopped being
// noticed, so 1.1 searches at every check instead. Its idea - the windows of the display not
// in use are the hidden ones - is only half true: the v1.2.x logs showed such a window stays
// up at its own size. This scan is therefore a race on the view list's order, and it is what
// the watch falls back to only when the scene route is not there. Every view of a class is
// tried, not only the first.
function activeBounds() {
  for (const name of WATCH) {
    for (const v of views(name)) {
      const w = v.window();
      if (!w) continue;
      if (has(w, "isHidden") && w.isHidden()) continue;      // a window SpringBoard keeps out of sight; the display not in use's may stay up (see above)
      const b = w.bounds();
      if (b && b.length >= 4 && b[2] > 0 && b[3] > 0) return b;
    }
  }
  return null;
}

function poll() {
  if (!on) return;
  const screens = cls("UIScreen");
  if (has(screens, "mainScreen")) {
    const m = screens.mainScreen().bounds();
    if (m && !same(m, lastMain)) { lastMain = m; log("mainScreen:", fmt(m)); }
  }
  const act = sceneOK ? activeSceneBounds() : activeBounds();
  if (!act || act.length < 4) {
    // 1.0 said nothing here and a stale watch looked like a quiet phone. Say so once, with what was found.
    if (++nullStreak === 5) {
      if (sceneOK) log("watch: the scene route gave no screen bounds");
      else log("watch: no watched window is up -", WATCH.map(n => n + "=" + views(n).length).join(" "));
    }
    return;
  }
  nullStreak = 0;
  if (lastSize && same(act, lastSize)) return;
  const was = lastSize;
  lastSize = act;
  if (!was) { log("watch:", fmt(act)); return; }        // the first sighting: only a baseline
  log("watch:", fmt(was), "->", fmt(act));
  const da = area(was), db = area(act);
  if (db < da * SHRUNK) noteClosed();                   // folded: the cover display is much smaller
  else if (db > da * GREW) noteOpened();                // unfolded; a rotation keeps the area and is ignored
}

function noteClosed() {
  closed = true;
  const id = ++gen;
  const wait = Number(pref("delay"));
  after(wait > 0 ? wait : 0.05, () => { if (id === gen && closed) doLock(); });
}
function noteOpened() {
  closed = false;
  gen++;                       // a lock that waits to fire is cancelled
  log("unfolded");
}
// frontDisplayDidChange: has not fired yet (right after injection): the app in front is
// unknown and CloseLock does not lock - the safe side of the automation. The message
// fires as soon as the app in front changes; whether a fold fires it too is one thing
// the log will show.
function doLock() {
  if (frontApp === undefined) { log("folded, but the app in front is not known - not locking"); return; }
  if (frontApp !== null) { log("folded, but " + frontApp + " is in front - not locking"); return; }
  // 1.5: with the setting off, a PiP video is an app in front too - it floats over the
  // home screen, so the check above sees "home" and would lock over the video.
  if (!pref("pipLock")) {
    const pip = pipWindows();
    if (pip.length) { log("folded on the home screen, but PiP is up (" + pip.join(", ") + ") - not locking"); return; }
  }
  log("folded on the home screen - locking");
  send(sb(), "_simulateLockButtonPress");
}

// What the device exposes that might know about the hinge. Only respondsToSelector: checks -
// nothing is called that is not known to exist.
function probeSelectors(label, obj, sels) {
  if (!obj) { log("probe:", label + ": no object"); return; }
  const found = sels.filter(s => has(obj, s));
  log("probe:", label + ":", found.length ? found.join(" ") : "nothing hinge-like");
}
function probeReport() {
  log("probe:", device.model, device.system, "duo:", device.duo ? "yes" : "no");
  const screens = cls("UIScreen");
  const all = has(screens, "screens") ? arr(screens.call("screens")) : [];
  const main = has(screens, "mainScreen") ? screens.mainScreen() : null;
  log("probe: screens:", all.length ? all.map(s => fmt(s.bounds())).join(" | ") : "none",
      "| mainScreen:", main ? fmt(main.bounds()) : "-");
  probeSelectors("screen", all[0] || main, ["hinge", "hinges", "hingeAngle", "hingeStatus", "foldState", "isFolded", "isClosed"]);
  const app = sb();
  probeSelectors("UIApplication", app, ["hinge", "hingeState", "foldState", "isFolded", "hingeManager", "_hingeManager", "windowSceneManager"]);
  const mgr = has(app, "windowSceneManager") ? app.call("windowSceneManager") : null;
  probeSelectors("windowSceneManager", mgr, ["activeDisplayWindowScene", "embeddedDisplayWindowScene", "connectedWindowScenes"]);
  log("probe: active scene screen:", fmt(activeSceneBounds()));
  const hinge = cls("UIHinge");
  if (hinge) probeSelectors("UIHinge class methods", hinge, ["currentHinge", "sharedHinge", "hinge", "hinges", "defaultHinge", "allHinges"]);
  else log("probe: UIHinge: no such class");
  const scenes = arr(has(app, "connectedScenes") ? app.connectedScenes() : []);
  log("probe: scenes:", scenes.length);
  probeSelectors("scene", scenes[0], ["hinge", "hingeState", "foldState", "screen"]);
  const dev = cls("UIDevice");
  probeSelectors("UIDevice", has(dev, "currentDevice") ? dev.currentDevice() : null, ["hingeAngle", "hingeState", "foldState", "isFolded"]);
  log("probe: views:", WATCH.map(n => n + "=" + views(n).length).join(" "));
  log("probe: watched window:", fmt(activeBounds()));
  const pip = pipWindows();
  log("probe: PiP windows:", pip.length ? pip.join(", ") : "none", "| pipLock:", pref("pipLock") ? "on" : "off");
  log("probe: lock:", has(app, "_simulateLockButtonPress") ? "_simulateLockButtonPress: yes" : "_simulateLockButtonPress: NO - cannot lock");
}

function arm() { if (on && !stopPoll) stopPoll = every(POLL, poll); }
function start() {
  log("CloseLock", VERSION, "on", device.model, device.system);
  if (pref("probe")) probeReport();
  sceneOK = sceneRoute();
  log("watch:", sceneOK ? "the scene route - the display in use, as SpringBoard tracks it"
                        : "no scene route - the window scan instead");
  if (!hook("SpringBoard", "frontDisplayDidChange:", (self, orig, display) => {
    orig();
    noteFront(has(display, "bundleIdentifier") ? display.bundleIdentifier() : null);
  })) log("frontDisplayDidChange: cannot be hooked - the app in front stays unknown");
  arm();
}
if (!device.duo) log("CloseLock:", device.model, "is not an iPhone Duo - no hinge to watch, doing nothing");
else start();
onSwitch(state => {
  on = state;
  if (!on) { gen++; closed = false; if (stopPoll) { stopPoll(); stopPoll = null; } }
  // on again: what was learned while off is stale - the app in front and the screen are looked for anew
  else { frontApp = undefined; lastSize = null; closed = false; gen++; nullStreak = 0; arm(); }
});
