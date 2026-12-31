import {InjectionManager} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const O_TILING = 'o-tiling@oliwebd.github.com';

export class Tuiles {
    constructor({accueillir, placeDe, rectangleDe}) {
        this._accueillir = accueillir;
        this._placeDe = placeDe;
        this._rectangleDe = rectangleDe;
        this._injections = new InjectionManager();
        this._actives = true;
    }

    async brancher() {
        const dossier = Main.extensionManager.lookup(O_TILING)?.dir;
        if (!dossier)
            return;
        const charger = chemin => import(dossier.resolve_relative_path(chemin).get_uri());
        const [moteur, {AutoTiler}, {Forest}, {Fork}, {reconstruct_workspace: reconstruire}, {Rectangle}] = await Promise.all([
            'extension.js', 'engine/auto_tiler.js', 'engine/forest.js', 'engine/fork.js',
            'engine/reconstruct.js', 'utils/rectangle.js',
        ].map(charger));
        if (!this._actives)
            return;
        this._moteur = moteur;
        this._reconstruire = reconstruire;
        this._Rectangle = Rectangle;
        this._garderLesPlaces(AutoTiler.prototype, moteur.Ext.prototype);
        this._garderLesProportions(Fork.prototype);
        this._garderLArbre(Forest.prototype);
    }

    debrancher() {
        this._actives = false;
        this._moteur = null;
        this._injections.clear();
    }

    gere(win) {
        const ext = this._moteur?.ext;
        return Boolean(ext?.auto_tiler && ext.get_window(win)?.is_tilable(ext));
    }

    disposer(numero) {
        const {ext} = this._moteur;
        const tuileur = ext.auto_tiler;
        const index = numero - 1;
        const ecran = global.display.get_primary_monitor();
        const presentes = [...ext.windows.values()].filter(fenetre => fenetre.actor_exists() &&
            fenetre.workspace_id() === index && fenetre.meta.get_monitor() === ecran);
        const rangees = presentes.filter(fenetre => this._aSaPlace(fenetre.meta) && fenetre.is_tilable(ext) &&
            !fenetre.meta.minimized && !fenetre.is_maximized());
        const autres = presentes.filter(fenetre =>
            !rangees.includes(fenetre) && tuileur.attached.contains(fenetre.entity));

        for (const fenetre of [...rangees, ...autres]) {
            fenetre.ignore_detach = true;
            tuileur.attached.take_with(fenetre.entity,
                fourche => tuileur.forest.detach(ext, fourche, fenetre.entity));
            fenetre.ignore_detach = false;
            fenetre.known_workspace = index;
        }
        this._reconstruire(tuileur, ext, ecran, index, rangees.map(fenetre => this._modele(fenetre)));
        const sommet = tuileur.forest.find_toplevel([ecran, index]);
        if (sommet)
            tuileur.update_toplevel(ext, tuileur.forest.forks.get(sommet), ecran, ext.settings.smart_gaps());
        autres.forEach(fenetre => tuileur.auto_tile(ext, fenetre));
    }

    _modele({entity, meta}) {
        const rectangle = this._Rectangle.from_meta(this._rectangleDe(this._placeDe(meta)));
        return {entity, rect: () => rectangle, meta: {get_frame_rect: () => rectangle}};
    }

    _aSaPlace(win) {
        const place = this._placeDe(win);
        return Boolean(place) && !place.maximiser && win.get_workspace()?.index() === place.espace - 1;
    }

    _prendreEnCharge(win) {
        const depart = win.get_workspace();
        const nouvelle = this._accueillir(win);
        if (nouvelle && (win.is_maximized() || win.get_workspace() !== depart))
            return true;
        if (!this._aSaPlace(win))
            return false;
        this.disposer(this._placeDe(win).espace);
        return true;
    }

    _garderLesPlaces(tuileur, moteur) {
        const tuiles = this;
        this._injections.overrideMethod(tuileur, 'attach_to_workspace', attacher => function (ext, fenetre, id) {
            if (!tuiles._prendreEnCharge(fenetre.meta))
                attacher.call(this, ext, fenetre, id);
        });
        this._injections.overrideMethod(moteur, 'on_minimize', reduire => function (fenetre) {
            if (!fenetre.meta.minimized && tuiles._aSaPlace(fenetre.meta))
                delete fenetre.was_attached_to;
            reduire.call(this, fenetre);
        });
    }

    _garderLesProportions(fourche) {
        this._injections.overrideMethod(fourche, 'measure', mesurer => function (foret, ext, ...suite) {
            const {column_size: colonne, row_size: rangee} = ext;
            Object.assign(ext, {column_size: 1, row_size: 1});
            try {
                mesurer.call(this, foret, ext, ...suite);
            } finally {
                Object.assign(ext, {column_size: colonne, row_size: rangee});
            }
        });
    }

    _garderLArbre(foret) {
        this._injections.overrideMethod(foret, 'detach', detacher => function (ext, origine, entite) {
            const pile = ext.windows.get(entite)?.stack ?? null;
            const orientations = new Map(Array.from(this.forks.iter(), ([, fourche]) => [fourche, fourche.orientation]));
            const resultat = detacher.call(this, ext, origine, entite);
            if (!resultat)
                return resultat;
            const [, fourche] = resultat;
            fourche.orientation = orientations.get(fourche);
            fourche.orientation_changed = false;
            const restantes = [fourche.left, fourche.right].find(branche => branche?.inner.idx === pile)?.inner.entities;
            if (pile !== null && restantes?.length === 1)
                ext.auto_tiler.unstack(ext, fourche, ext.windows.get(restantes[0]));
            return resultat;
        });
    }
}
