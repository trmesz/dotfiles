import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import GLib from 'gi://GLib';
import St from 'gi://St';

import {Extension, InjectionManager} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as IconGrid from 'resource:///org/gnome/shell/ui/iconGrid.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

// violet clair : pour changer de teinte, modifier ces trois nombres (0 à 255)
const TEINTE = {red: 214, green: 158, blue: 230, alpha: 255};
const NOM = 'dock-violet';

// au lancement : l'icône s'enfonce puis revient (au lieu du zoom flou de GNOME)
function pression() {
    const image = this.child;
    if (!image)
        return;
    image.set_pivot_point(0.5, 0.5);
    image.ease({
        scale_x: 0.82,
        scale_y: 0.82,
        duration: 110,
        mode: Clutter.AnimationMode.EASE_OUT_QUAD,
        onComplete: () => image.ease({
            scale_x: 1,
            scale_y: 1,
            duration: 320,
            mode: Clutter.AnimationMode.EASE_OUT_BACK,
        }),
    });
}

export default class DockViolet extends Extension {
    enable() {
        this._remplacements = new InjectionManager();
        for (const methode of ['animateZoomOut', 'animateZoomOutAtPos'])
            this._remplacements.overrideMethod(IconGrid.BaseIcon.prototype, methode, () => pression);
        this._icones = new Map(); // image -> bouton
        this._parcourir();
        // le dock ajoute des icônes quand on ouvre une application
        this._minuteur = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 500, () => {
            this._parcourir();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _parcourir() {
        const visiter = (acteur, dansLeDock, bouton) => {
            const dock = dansLeDock || acteur.name === 'dashtodockContainer';
            if (acteur instanceof St.Button)
                bouton = acteur;
            if (dock && bouton && acteur instanceof St.Widget && acteur.has_style_class_name('overview-icon'))
                this._teinter(acteur, bouton);
            else
                acteur.get_children().forEach(enfant => visiter(enfant, dock, bouton));
        };
        visiter(Main.layoutManager.uiGroup, false, null);
    }

    _teinter(image, bouton) {
        if (this._icones.has(image))
            return;
        const effet = new Clutter.ColorizeEffect({tint: new Cogl.Color(TEINTE)});
        effet.enabled = !bouton.hover;
        image.add_effect_with_name(NOM, effet);
        bouton.connectObject('notify::hover', () => {
            effet.enabled = !bouton.hover;
            image.queue_redraw();
        }, image);
        image.connectObject('destroy', () => this._icones.delete(image), this);
        this._icones.set(image, bouton);
    }

    disable() {
        this._remplacements.clear();
        this._remplacements = null;
        if (this._minuteur)
            GLib.source_remove(this._minuteur);
        this._minuteur = null;
        for (const [image, bouton] of this._icones) {
            bouton.disconnectObject(image);
            image.disconnectObject(this);
            image.remove_effect_by_name(NOM);
        }
        this._icones = null;
    }
}
