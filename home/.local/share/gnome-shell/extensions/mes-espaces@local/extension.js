import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import {Extension, InjectionManager} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {APPLICATIONS, ESPACE_A_LA_DEMANDE, ESPACE_JEU, HORS_DU_DOCK, JEUX, MARGE, OUVRIR_A_LA_CONNEXION, TERMINAUX, NAVIGATEUR} from './places.js';
import {Tableau} from './tableau.js';

const RACCOURCIS = ['ouvrir-espace-1', 'ouvrir-espace-2', 'ouvrir-espace-3', 'ouvrir-espace-4', 'ouvrir-espace-5', 'ouvrir-espace-6', 'ouvrir-espace-7'];
const ATTENTE_MAX = 20; // secondes avant d'abandonner une ouverture
const DELAI_RESTAURATION = 6; // secondes laissées au navigateur pour rouvrir ses anciennes fenêtres
const SILENCE_A_LA_CONNEXION = 120; // secondes sans « … est prêt » après l'ouverture de session

// Vrai tant que l'ouverture de session n'est pas terminée. La variable survit au verrou,
// qui désactive puis réactive l'extension : l'ouverture reprend alors au déverrouillage.
let aOuvrir = OUVRIR_A_LA_CONNEXION;

// Fin de ce silence, fixée à la première activation. Survit elle aussi au verrou.
let finSilence = null;

// L'espace créé à la demande, ou null. Survit lui aussi au verrou.
let espaceNotes = null;

export default class MesEspaces extends Extension {
    enable() {
        this._timeouts = new Set();
        this._signaux = [];
        this._attendues = []; // fenêtres demandées par un raccourci, pas encore apparues
        this._nettoyages = new Set(); // signaux posés sur des fenêtres
        this._actif = true;
        this._occupe = false;
        this._cachees = new Set(); // fenêtres retirées du dock
        if (finSilence === null)
            this._retablirNombreEspaces();
        this._taireLesFenetresPretes();

        // au retour de l'écran verrouillé, les fenêtres existent déjà
        this._fenetres().forEach(win => this._cacher(win));
        this._surveillerEspaceNotes();

        this._connecter(global.display, 'window-created', (_d, win) => this._surveiller(win));

        if (aOuvrir) {
            const ouvrir = () => this._plusTard(3000, () => this._toutOuvrir().catch(logError));
            if (Main.layoutManager._startingUp)
                this._connecter(Main.layoutManager, 'startup-complete', ouvrir);
            else
                ouvrir();
        }

        const settings = this.getSettings();
        RACCOURCIS.forEach((nom, i) => {
            Main.wm.addKeybinding(nom, settings, Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
                Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW,
                () => this.ouvrirEspace(i + 1).catch(logError));
        });

        this._tableau = new Tableau();
    }

    disable() {
        this._actif = false;
        this._tableau?.destroy();
        this._tableau = null;
        this._injections.clear();
        this._oublierEspaceNotes?.();
        this._nettoyages.forEach(nettoyer => nettoyer());
        this._cachees.forEach(win => win.show_in_window_list());
        this._cachees.clear();
        RACCOURCIS.forEach(nom => Main.wm.removeKeybinding(nom));
        this._signaux.forEach(([objet, id]) => objet.disconnect(id));
        this._timeouts.forEach(id => GLib.source_remove(id));
        this._signaux = [];
        this._timeouts.clear();
        this._attendues.forEach(a => a.finir(null));
        this._attendues = [];
    }

    // Les applications ouvertes au démarrage ne sont pas annoncées par « … est prêt ».
    // Les autres notifications, et ces annonces une fois le démarrage passé, restent.
    _taireLesFenetresPretes() {
        finSilence ??= GLib.get_monotonic_time() + SILENCE_A_LA_CONNEXION * 1000000;
        this._injections = new InjectionManager();
        this._injections.overrideMethod(Main.messageTray, 'add', ajouter => function (source) {
            if (source.constructor.name === 'WindowAttentionSource' && GLib.get_monotonic_time() < finSilence)
                return;
            ajouter.call(this, source);
        });
    }

    _retablirNombreEspaces() {
        new Gio.Settings({schema_id: 'org.gnome.desktop.wm.preferences'})
            .set_int('num-workspaces', ESPACE_A_LA_DEMANDE - 1);
    }

    async ouvrirEspace(numero) {
        if (numero === ESPACE_A_LA_DEMANDE)
            this._creerEspaceNotes();
        const espace = global.workspace_manager.get_workspace_by_index(this._index(numero));
        if (!espace)
            return;
        espace.activate(global.get_current_time());

        // un second appui pendant l'ouverture ne doit pas tout lancer en double
        if (this._occupe)
            return;
        this._occupe = true;
        try {
            await this._remplir(numero);
            if (numero === TERMINAUX[0].espace && this._actif)
                this._fenetre(TERMINAUX[0].nom)?.activate(global.get_current_time());
        } finally {
            this._occupe = false;
        }
    }

    async _toutOuvrir() {
        if (this._occupe)
            return;
        this._occupe = true;
        try {
            for (const numero of [5, 2, 3, 1])
                await this._remplir(numero);
        } finally {
            this._occupe = false;
        }
        if (this._actif) {
            aOuvrir = false;
            global.workspace_manager.get_workspace_by_index(0)?.activate(global.get_current_time());
        }
    }

    async _remplir(numero) {
        if (!this._actif)
            return;
        // les applications d'abord : on n'attend pas leurs fenêtres
        for (const place of APPLICATIONS.filter(p => p.espace === numero))
            this._ouvrirApplication(place);
        // puis une par une, pour savoir quelle nouvelle fenêtre est laquelle
        for (const place of [NAVIGATEUR, ...TERMINAUX].filter(p => p.espace === numero)) {
            if (!this._actif)
                return;
            await this._ouvrirFenetre(place);
        }
    }

    _ouvrirApplication(place) {
        const ouverte = this._fenetre(place.nom) ??
            this._fenetres().find(w => this._convient(w, place));
        if (ouverte) {
            this._placer(ouverte, place);
            return;
        }
        if (place.aLaDemande)
            return;
        // relancer l'application fait aussi réapparaître Steam ou Discord réduits près de l'horloge
        const info = Shell.AppSystem.get_default().lookup_app(place.app)?.get_app_info();
        info?.launch([], global.create_app_launch_context(0, -1));
    }

    _ouvrirFenetre(place) {
        const ouverte = this._fenetre(place.nom);
        if (ouverte) {
            this._placer(ouverte, place);
            return Promise.resolve(ouverte);
        }
        const etaitFermee = Shell.AppSystem.get_default().lookup_app(place.app)?.state === Shell.AppState.STOPPED;
        return new Promise(resoudre => {
            const attente = {place};
            attente.finir = win => {
                this._attendues = this._attendues.filter(a => a !== attente);
                // seulement si c'est nous qui l'avons démarrée : sinon ses fenêtres sont en cours d'utilisation
                if (place.rangerLesAutres && etaitFermee && this._actif)
                    this._plusTard(DELAI_RESTAURATION * 1000, () => this._rangerLesAutres(place));
                resoudre(win);
            };
            this._attendues.push(attente);
            this._plusTard(ATTENTE_MAX * 1000, () => attente.finir(null));
            try {
                Gio.Subprocess.new(place.commande, Gio.SubprocessFlags.NONE);
            } catch (e) {
                logError(e, `mes-espaces : impossible de lancer ${place.commande[0]}`);
                attente.finir(null);
            }
        });
    }

    // Met de côté, sans rien fermer, les fenêtres que l'application a rouvertes d'elle-même.
    _rangerLesAutres(place) {
        const tracker = Shell.WindowTracker.get_default();
        for (const win of this._fenetres()) {
            if (win._mesEspaces || win.get_window_type() !== Meta.WindowType.NORMAL || win.get_transient_for() ||
                tracker.get_window_app(win)?.get_id() !== place.app)
                continue;
            win.change_workspace_by_index(this._index(place.espace), false);
            win.minimize();
        }
    }

    _surveiller(win) {
        if (win.get_window_type() !== Meta.WindowType.NORMAL)
            return;
        let fini = false;
        const ids = [];
        const arreter = () => {
            fini = true;
            ids.forEach(id => win.disconnect(id));
            ids.length = 0;
            this._nettoyages.delete(arreter);
        };
        this._nettoyages.add(arreter);
        const essayer = () => {
            if (fini)
                return;
            const placee = this._attribuer(win) || this._maximiser(win);
            // après le placement : une fois cachée, la fenêtre n'est plus rattachée à son application
            const cachee = this._cacher(win);
            if (placee || cachee)
                arreter();
        };
        // le titre et l'application ne sont pas toujours connus à la création
        ids.push(win.connect('shown', () => this._plusTard(100, essayer)));
        ids.push(win.connect('notify::title', () => this._plusTard(100, essayer)));
        ids.push(win.connect('unmanaged', arreter));
        this._plusTard(300, essayer);
        this._plusTard(ATTENTE_MAX * 1000, () => fini || arreter());
    }

    // Retire du dock une fenêtre d'une application de HORS_DU_DOCK.
    _cacher(win) {
        if (this._cachees.has(win))
            return true;
        const app = Shell.WindowTracker.get_default().get_window_app(win)?.get_id();
        if (win.get_window_type() !== Meta.WindowType.NORMAL || !HORS_DU_DOCK.includes(app))
            return false;
        win.hide_from_window_list();
        this._cachees.add(win);
        const id = win.connect('unmanaged', () => this._cachees.delete(win));
        const oublier = () => {
            win.disconnect(id);
            this._nettoyages.delete(oublier);
        };
        this._nettoyages.add(oublier);
        return true;
    }

    // Donne sa place à une nouvelle fenêtre. Renvoie false tant qu'on ne la reconnaît pas.
    _attribuer(win) {
        if (win._mesEspaces)
            return true;
        if (this._estUnJeu(win)) {
            this._placerJeu(win);
            return true;
        }
        const attente = this._attendues.find(a => this._convient(win, a.place));
        if (attente) {
            this._placer(win, attente.place);
            attente.finir(win);
            return true;
        }
        const place = APPLICATIONS.find(p => this._convient(win, p));
        if (place && !this._fenetre(place.nom)) {
            this._placer(win, place);
            return true;
        }
        return false;
    }

    // Une fenêtre du navigateur ouverte à la main reste sur son espace, mais en grand.
    _maximiser(win) {
        const app = Shell.WindowTracker.get_default().get_window_app(win)?.get_id();
        if (!NAVIGATEUR.maximiser || app !== NAVIGATEUR.app || win.get_transient_for() ||
            !NAVIGATEUR.fenetrePrincipale.test(win.get_title() ?? ''))
            return false;
        let disparue = false;
        const id = win.connect('unmanaged', () => (disparue = true));
        const oublier = () => {
            win.disconnect(id);
            this._nettoyages.delete(oublier);
        };
        this._nettoyages.add(oublier);
        win.maximize();
        // Zen peut reprendre son ancienne taille juste après s'être ouvert
        this._plusTard(800, () => {
            if (!disparue)
                win.maximize();
            oublier();
        });
        return true;
    }

    _estUnJeu(win) {
        const classe = win.get_wm_class() ?? '';
        if (JEUX.test(classe))
            return true;
        if (/^steam/i.test(classe) || win.get_pid() <= 0)
            return false;
        // Steam donne à chaque jeu qu'il lance la variable SteamAppId
        try {
            const [, octets] = GLib.file_get_contents(`/proc/${win.get_pid()}/environ`);
            return /(^|\0)SteamAppId=[1-9]/.test(new TextDecoder().decode(octets));
        } catch {
            return false;
        }
    }

    // Ni redimensionné ni sorti du plein écran : on le déplace seulement, et on le suit.
    _placerJeu(win) {
        win._mesEspaces = 'jeu';
        if (win.is_on_all_workspaces())
            return;
        win.change_workspace_by_index(this._index(ESPACE_JEU), false);
        win.activate(global.get_current_time());
    }

    _convient(win, place) {
        if (win.get_window_type() !== Meta.WindowType.NORMAL || win.get_transient_for() || win._mesEspaces)
            return false;
        const app = Shell.WindowTracker.get_default().get_window_app(win)?.get_id();
        const titre = win.get_title() ?? '';
        return app === place.app &&
            (!place.titre || place.titre.test(titre)) &&
            !place.titreExclu?.test(titre);
    }

    _fenetres() {
        return global.get_window_actors().map(a => a.meta_window).filter(Boolean);
    }

    _fenetre(nom) {
        return this._fenetres().find(w => w._mesEspaces === nom) ?? null;
    }

    _placer(win, place) {
        win._mesEspaces = place.nom;
        // « Toujours sur l'espace visible » est un choix de l'utilisateur : on n'y touche pas
        if (win.is_on_all_workspaces())
            return;
        const nouveau = place.creeLEspace && this._creerEspaceNotes();
        // l'espace des notes n'a pas pu être créé : la fenêtre reste où elle est
        if (this._index(place.espace) < 0)
            return;

        let disparue = false;
        const id = win.connect('unmanaged', () => (disparue = true));
        const oublier = () => {
            win.disconnect(id);
            this._nettoyages.delete(oublier);
        };
        this._nettoyages.add(oublier);
        const appliquer = () => {
            if (disparue)
                return;
            if (win.is_fullscreen())
                win.unmake_fullscreen();
            if (win.is_maximized() && !place.maximiser)
                win.unmaximize();
            const ecran = global.display.get_primary_monitor();
            // recalculé à chaque fois : l'espace des notes peut avoir disparu
            const index = this._index(place.espace);
            const espace = global.workspace_manager.get_workspace_by_index(index);
            if (!espace)
                return;
            win.change_workspace_by_index(index, false);
            if (place.maximiser) {
                if (win.get_monitor() !== ecran)
                    win.move_to_monitor(ecran);
                win.maximize();
                return;
            }
            const aire = espace.get_work_area_for_monitor(ecran);
            const [x, y, l, h] = place.zone;
            const demi = MARGE / 2;
            let gauche = Math.round(aire.x + demi + x * (aire.width - MARGE) + demi);
            const haut = Math.round(aire.y + demi + y * (aire.height - MARGE) + demi);
            let largeur = Math.round(l * (aire.width - MARGE) - MARGE);
            const hauteur = Math.round(h * (aire.height - MARGE) - MARGE);
            if (place.carre) {
                gauche += largeur - hauteur;
                largeur = hauteur;
            } else if (place.resteDuCarre) {
                largeur -= hauteur + MARGE;
            }
            win.move_resize_frame(true, gauche, haut, largeur, hauteur);
        };
        appliquer();
        // certaines applications reprennent leur ancienne taille juste après s'être ouvertes
        this._plusTard(500, appliquer);
        this._plusTard(1500, () => {
            appliquer();
            oublier();
        });
        if (nouveau) {
            // l'autre application, si elle est déjà ouverte, rejoint sa place
            for (const autre of APPLICATIONS.filter(p => p.espace === place.espace && p !== place)) {
                const ouverte = this._fenetre(autre.nom);
                if (ouverte)
                    this._placer(ouverte, autre);
            }
            this._espaceNotes()?.activate_with_focus(win, global.get_current_time());
        }
    }

    // Position réelle (à partir de 0) d'un espace de places.js ; -1 s'il n'existe pas.
    _index(numero) {
        const existe = this._espaceNotes();
        if (numero === ESPACE_A_LA_DEMANDE)
            return existe ? existe.index() : -1;
        return numero - 1 - (numero > ESPACE_A_LA_DEMANDE && !existe ? 1 : 0);
    }

    _espaceNotes() {
        const gestion = global.workspace_manager;
        for (let i = 0; i < gestion.n_workspaces; i++) {
            if (gestion.get_workspace_by_index(i) === espaceNotes)
                return espaceNotes;
        }
        return null;
    }

    // Renvoie true si l'espace vient d'être créé.
    _creerEspaceNotes() {
        if (this._espaceNotes())
            return false;
        const gestion = global.workspace_manager;
        espaceNotes = gestion.append_new_workspace(false, global.get_current_time());
        gestion.reorder_workspace(espaceNotes, ESPACE_A_LA_DEMANDE - 1);
        this._surveillerEspaceNotes();
        return true;
    }

    // Supprime l'espace des notes une fois sa dernière fenêtre partie.
    _surveillerEspaceNotes() {
        const espace = this._espaceNotes();
        if (!espace)
            return;
        this._oublierEspaceNotes?.();
        const id = espace.connect('window-removed', () => this._plusTard(1000, () => {
            if (this._espaceNotes() !== espace || espace.list_windows().some(w =>
                w.get_window_type() === Meta.WindowType.NORMAL && !w.is_on_all_workspaces()))
                return;
            this._oublierEspaceNotes?.();
            espaceNotes = null;
            global.workspace_manager.remove_workspace(espace, global.get_current_time());
        }));
        this._oublierEspaceNotes = () => {
            espace.disconnect(id);
            this._oublierEspaceNotes = null;
        };
    }

    _connecter(objet, signal, fonction) {
        this._signaux.push([objet, objet.connect(signal, fonction)]);
    }

    _plusTard(ms, fonction) {
        const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
            this._timeouts.delete(id);
            fonction();
            return GLib.SOURCE_REMOVE;
        });
        this._timeouts.add(id);
    }
}
