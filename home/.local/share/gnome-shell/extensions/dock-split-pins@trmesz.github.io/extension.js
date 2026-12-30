// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 trmesz
//
// Ubuntu Dock has a fixed order: pinned apps, the separator, running apps and
// the Trash. This lets all of them be arranged freely by drag and drop.
//
// Pins stay ordinary GNOME favorites, so disabling the extension loses nothing.
//
// The separator and drag-and-drop handling are adapted from GNOME Shell's
// dash.js and from Ubuntu Dock (Dash to Dock), both GPL-2.0-or-later.
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import St from 'gi://St';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as AppFavorites from 'resource:///org/gnome/shell/ui/appFavorites.js';
import * as Dash from 'resource:///org/gnome/shell/ui/dash.js';
import * as DND from 'resource:///org/gnome/shell/ui/dnd.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const KEY = 'favorite-apps';
const TRASH = 'location:trash:///';
// The layout lists app ids, plus these two markers.
const SEPARATOR = '|';
const RUNNING = '*'; // where running apps that are not pinned show up

const appOf = actor => actor.child?._delegate?.app;
const idOf = actor => appOf(actor).get_id();
const appItems = dash =>
    dash._box.get_children().filter(a => appOf(a) && !a.animatingOut);

// Pinned apps, Trash and drives keep a place; other running apps do not.
function tokenOf(dash, actor) {
    if (actor === dash._separator)
        return SEPARATOR;
    const favorites = AppFavorites.getAppFavorites().getFavoriteMap();
    const id = idOf(actor);
    return id in favorites || appOf(actor).location ? id : RUNNING;
}

export default class DockSplitPins extends Extension {
    enable() {
        this._statePath = GLib.build_filenamev(
            [GLib.get_user_config_dir(), 'dock-split-pins.json']);
        this._order = this._load();
        this._reconcile();
        this._docks = new Map();
        this._favoritesId = global.settings.connect(
            `changed::${KEY}`, () => this._reconcile());
        // Docks are rebuilt on monitor or settings changes.
        this._childAddedId = Main.layoutManager.uiGroup.connect(
            'child-added', (_, actor) => {
                if (actor.name === 'dashtodockContainer')
                    this._queueAttach();
            });
        this._queueAttach();
    }

    disable() {
        global.settings.disconnect(this._favoritesId);
        Main.layoutManager.uiGroup.disconnect(this._childAddedId);
        if (this._idleId)
            GLib.source_remove(this._idleId);
        this._idleId = 0;
        for (const [dash, {workId, destroyId}] of this._docks) {
            dash.disconnect(destroyId);
            delete dash._redisplay;
            delete dash.handleDragOver;
            delete dash.acceptDrop;
            delete dash._dropBefore;
            delete dash._dropSlots;
            dash._workId = workId;
            this._restoreOrder(dash);
            dash._queueRedisplay();
        }
        this._docks = null;
        this._order = null;
    }

    _load() {
        try {
            const [, bytes] = GLib.file_get_contents(this._statePath);
            const {order, right} = JSON.parse(new TextDecoder().decode(bytes));
            if (Array.isArray(order))
                return order;
            // Version 1.0 only stored which pins were right of the separator.
            const ids = global.settings.get_strv(KEY);
            return [
                ...ids.filter(id => !right.includes(id)),
                SEPARATOR, RUNNING,
                ...ids.filter(id => right.includes(id)),
            ];
        } catch {
            return []; // first run, or unreadable file
        }
    }

    _save() {
        try {
            GLib.file_set_contents(this._statePath,
                JSON.stringify({order: this._order}));
        } catch (e) {
            console.error(`Dock Split Pins: cannot save: ${e.message}`);
        }
    }

    // Keeps the layout in step with the apps pinned or unpinned elsewhere.
    _reconcile() {
        const ids = global.settings.get_strv(KEY);
        const order = this._order.filter(token => ids.includes(token) ||
            token === SEPARATOR || token === RUNNING ||
            token.startsWith('location:'));
        if (!order.includes(SEPARATOR))
            order.push(SEPARATOR);
        if (!order.includes(RUNNING))
            order.splice(order.indexOf(SEPARATOR) + 1, 0, RUNNING);
        if (!order.includes(TRASH))
            order.push(TRASH);

        const appSystem = Shell.AppSystem.get_default();
        for (const id of ids.filter(i => !order.includes(i))) {
            // An app pinned while running stays where it was shown.
            const app = appSystem.lookup_app(id);
            const running = app && app.state !== Shell.AppState.STOPPED;
            order.splice(order.indexOf(running ? RUNNING : SEPARATOR), 0, id);
        }
        this._order = order;
        this._save();
    }

    _queueAttach() {
        if (this._idleId)
            return;
        this._idleId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._idleId = 0;
            for (const actor of Main.layoutManager.uiGroup.get_children()) {
                if (actor.name === 'dashtodockContainer')
                    this._findDashes(actor);
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    _findDashes(actor) {
        if (actor._box && actor._dashContainer)
            this._attach(actor);
        else
            actor.get_children().forEach(child => this._findDashes(child));
    }

    _attach(dash) {
        if (this._docks.has(dash))
            return;

        const workId = dash._workId;
        dash._redisplay = () => {
            this._restoreOrder(dash);
            Object.getPrototypeOf(dash)._redisplay.call(dash);
            this._arrange(dash);
        };
        dash.handleDragOver = source => this._dragOver(dash, source);
        dash.acceptDrop = source => this._drop(dash, source);
        dash._workId = Main.initializeDeferredWork(
            dash._box, () => dash._redisplay());

        const destroyId = dash.connect('destroy', () => this._docks?.delete(dash));
        this._docks.set(dash, {workId, destroyId});
        dash._queueRedisplay();
    }

    // Puts icons back in the dock's own order before it redraws: pins first,
    // then running apps, drives and the Trash.
    _restoreOrder(dash) {
        const favorites = AppFavorites.getAppFavorites().getFavorites()
            .map(app => app.get_id());
        const rank = item => {
            const pin = favorites.indexOf(idOf(item));
            if (pin >= 0)
                return pin;
            if (idOf(item) === TRASH)
                return favorites.length + 2;
            return favorites.length + (appOf(item).location ? 1 : 0);
        };
        appItems(dash)
            .sort((a, b) => rank(a) - rank(b))
            .forEach((item, index) => dash._box.set_child_at_index(item, index));
    }

    _arrange(dash) {
        const box = dash._box;
        const items = appItems(dash);
        const placed = new Map(items
            .filter(i => tokenOf(dash, i) !== RUNNING)
            .map(i => [idOf(i), i]));
        const running = items.filter(i => tokenOf(dash, i) === RUNNING);

        // A newly mounted drive goes at the end.
        const added = [...placed.keys()].filter(id => !this._order.includes(id));
        if (added.length) {
            this._order.push(...added);
            this._save();
        }

        // The dock skips the separator when it has nothing to split.
        if (!dash._separator) {
            dash._separator = new St.Widget({
                style_class: 'dash-separator',
                x_align: dash._isHorizontal
                    ? Clutter.ActorAlign.FILL : Clutter.ActorAlign.CENTER,
                y_align: dash._isHorizontal
                    ? Clutter.ActorAlign.CENTER : Clutter.ActorAlign.FILL,
                width: dash._isHorizontal ? -1 : dash.iconSize,
                height: dash._isHorizontal ? dash.iconSize : -1,
            });
            box.add_child(dash._separator);
        }

        const sequence = this._order.flatMap(token => {
            if (token === SEPARATOR)
                return dash._separator;
            if (token === RUNNING)
                return running;
            return placed.get(token) ?? [];
        });
        sequence.forEach((actor, index) => {
            if (index)
                box.set_child_above_sibling(actor, sequence[index - 1]);
            else
                box.set_child_at_index(actor, 0);
        });

        dash._updateNumberOverlay();
        box.queue_relayout();
    }

    _draggedApp(source) {
        const app = Dash.Dash.getAppFromSource(source);
        if (!app || app.is_window_backed() ||
            !global.settings.is_writable(KEY))
            return null;
        return app;
    }

    // Screen position of everything the dragged icon can be dropped around.
    // A centred dock shifts once the placeholder appears, so this is measured
    // before that.
    _measure(dash, app) {
        const rtl = dash._isHorizontal &&
            dash._box.get_text_direction() === Clutter.TextDirection.RTL;
        const actors = dash._box.get_children().filter(
            a => a === dash._separator || appOf(a) && !a.animatingOut);
        const slots = actors.map((actor, index) => {
            const [x, y] = actor.get_transformed_position();
            const [width, height] = actor.get_transformed_size();
            let middle = dash._isHorizontal ? x + width / 2 : y + height / 2;
            // A separator at either end needs room to be dropped beyond.
            if (actor === dash._separator) {
                const reach = (rtl ? -1 : 1) * dash.iconSize / 2;
                if (index === 0)
                    middle += reach;
                else if (index === actors.length - 1)
                    middle -= reach;
            }
            return {actor, middle, token: tokenOf(dash, actor)};
        });
        return {
            rtl,
            slots: slots.filter(s => s.actor === dash._separator ||
                idOf(s.actor) !== app.get_id()),
        };
    }

    _dragOver(dash, source) {
        const app = this._draggedApp(source);
        if (!app)
            return DND.DragMotionResult.NO_DROP;

        if (!dash._dragPlaceholder || !dash._dropSlots)
            dash._dropSlots = this._measure(dash, app);
        const {rtl, slots} = dash._dropSlots;
        const [x, y] = global.get_pointer();
        const pointer = dash._isHorizontal ? x : y;
        const next = slots.find(
            s => rtl ? pointer >= s.middle : pointer <= s.middle);
        const before = next?.token ?? null;
        if (dash._dragPlaceholder && dash._dropBefore === before)
            return DND.DragMotionResult.MOVE_DROP;

        const fadeIn = !dash._dragPlaceholder;
        dash._dragPlaceholder?.destroy();

        const placeholder = new Dash.DashItemContainer();
        placeholder.setChild(new St.Bin({style_class: 'placeholder'}));
        placeholder.child.set_width(dash.iconSize);
        placeholder.child.set_height(dash.iconSize / 2);

        const children = dash._box.get_children();
        const index = next ? children.indexOf(next.actor) : -1;
        dash._box.insert_child_at_index(
            placeholder, index < 0 ? children.length : index);
        placeholder.show(fadeIn);

        dash._dragPlaceholder = placeholder;
        dash._dropBefore = before;
        return DND.DragMotionResult.MOVE_DROP;
    }

    _drop(dash, source) {
        const app = this._draggedApp(source);
        if (!app)
            return false;
        if (!dash._dragPlaceholder)
            return true;

        const id = app.get_id();
        const order = this._order.filter(token => token !== id);
        const index = order.indexOf(dash._dropBefore);
        order.splice(index < 0 ? order.length : index, 0, id);
        this._order = order;
        this._save();

        // Trash and drives are moved but never pinned.
        if (!app.location) {
            const pins = new Set([...global.settings.get_strv(KEY), id]);
            global.settings.set_strv(KEY, order.filter(t => pins.has(t)));
        }
        // Moving across a marker leaves the favorites list as it was.
        for (const dock of this._docks.keys())
            dock._queueRedisplay();
        return true;
    }
}
