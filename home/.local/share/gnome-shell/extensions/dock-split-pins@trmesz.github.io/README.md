# Dock Split Pins

Arrange **everything** on Ubuntu Dock by drag and drop.

Ubuntu Dock keeps pinned apps before the separator and the Trash at the end.
With this GNOME Shell extension, you choose the order:

    [ Files ] [ Trash ]  |  [ Terminal ] [ Settings ]

- Drag any icon anywhere, on either side of the separator, the Trash included.
- Dragging a running, unpinned app pins it where you drop it.
- "Pin to Dash" on a running app keeps it among the running apps.
- Running apps that are not pinned stay grouped together.
- Pins remain ordinary GNOME favorites. Disable the extension and the dock is
  back to its usual order; nothing is lost.

The "Show Apps" button is not part of this: Ubuntu Dock has its own setting for
its position.

## Requirements

GNOME Shell 50 with Ubuntu Dock. Other versions and docks are untested.

## Install

```bash
git clone https://github.com/trmesz/dock-split-pins \
  ~/.local/share/gnome-shell/extensions/dock-split-pins@trmesz.github.io
```

Log out and back in (needed on Wayland), then:

```bash
gnome-extensions enable dock-split-pins@trmesz.github.io
```

## Uninstall

```bash
gnome-extensions uninstall dock-split-pins@trmesz.github.io
```

The icon order is stored in `~/.config/dock-split-pins.json`.

## How it works

The extension overrides the redraw and drag-and-drop methods of each dock
instance, and restores them when disabled. Because these are internal to Ubuntu
Dock and GNOME Shell, a major update can break it.

## License

Copyright (C) 2026 trmesz. GPL-2.0-or-later.

Parts are adapted from GNOME Shell and Ubuntu Dock (Dash to Dock), under the
same license.
