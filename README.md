# jinsb-Tweaks

A [jinsb](https://github.com/34306/jinsb) source by Tweakkinn, with one tweak:
**CloseLock** for the iPhone Duo.

## What CloseLock does when you fold the phone

- **Fold closed on the home screen → the screen locks.**
- **Fold with an app in front → no lock**: the app carries on to the cover display.
- **Fold with a PiP video playing** → the *Lock when folded with a PiP video playing*
  setting decides: **on** (the default) it locks; **off**, the video counts as an app in
  front and the fold leaves it be.

This is the community's "Lock On Close when no app is open" Shortcuts automation without
Shortcuts. Keep the system Close to Lock setting (iOS 27.3 and later) off, or it overrides
this. The fold is read from the display in use — SpringBoard's window-scene route jinsb's
own Duo tweaks take: a fold loses at least a quarter of the screen's area, an opening
gains a third, a rotation is ignored. The lock waits a short, adjustable delay and is
cancelled if the phone is reopened first.

## Add it to the app

Sources tab → **+** →

    https://raw.githubusercontent.com/Tweakkinn/jinsb-Tweaks/main/repo.json

then **GET** CloseLock, switch it on in the Tweaks tab and Inject. CloseLock is Duo-only;
jinsb leaves it out on other devices. The site files (`repo.json`, `packages/`, `icons/`)
are built from `source/` with `./build.sh` — commit and push them.

## Credits

- **jinsb** — [34306](https://github.com/34306/jinsb): the platform, the script API and
  the source template; the window-scene fold signal follows jinsb's own Duo tweaks
  (MilkyWay, Dock5, DuoMirror).
- **Triggr Lite** — [Jond_ie](https://github.com/Jond-ie/jonsb) (GPL-3.0): the lock
  primitive (`_simulateLockButtonPress`) and the front-display tracking
  (`frontDisplayDidChange:`) CloseLock borrows as messages and ideas — no code copied, so
  CloseLock stays under this repo's MIT. The fake-SpringBoard test harness (`tests/`)
  follows that repo's tests in idea, not in code.
- **Tweakkinn**: the tweak, the source layout, the icons and the site.

## Licence

MIT. The code and documentation were produced with an AI coding assistant under
Tweakkinn's direction.
