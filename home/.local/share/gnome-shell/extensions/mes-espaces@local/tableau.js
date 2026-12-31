import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Soup from 'gi://Soup?version=3.0';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {MediaMessage} from 'resource:///org/gnome/shell/ui/messageList.js';
import {MprisSource} from 'resource:///org/gnome/shell/ui/mpris.js';

import {ESPACE_TABLEAU, METEO} from './places.js';

const LARGEUR = 380;
const BORD = 24;
const MARGE_INTERIEURE = 24;
const ECART = 16;
const LARGEUR_PETITE = (LARGEUR - 2 * MARGE_INTERIEURE - ECART) / 2;
const SECONDES_ENTRE_MESURES = 3;
const MS_ENTRE_METEOS = 30 * 60 * 1000;
const MS_AVANT_REESSAI = 60 * 1000;
const JOURS_PREVUS = 3;

const FICHIER_COULEURS = GLib.build_filenamev([GLib.get_user_config_dir(), 'violette', 'accord.json']);
const ACCENT = '#cba6f7';

const CIELS = [
    [0, 'Dégagé', 'clear'],
    [2, 'Peu nuageux', 'few-clouds'],
    [3, 'Couvert', 'overcast'],
    [48, 'Brouillard', 'fog'],
    [57, 'Bruine', 'showers-scattered'],
    [67, 'Pluie', 'showers'],
    [77, 'Neige', 'snow'],
    [82, 'Averses', 'showers-scattered'],
    [86, 'Averses de neige', 'snow'],
    [99, 'Orage', 'storm'],
];

const ADRESSE_METEO = 'https://api.open-meteo.com/v1/forecast' +
    `?latitude=${METEO.latitude}&longitude=${METEO.longitude}` +
    '&current=temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code,is_day' +
    '&daily=weather_code,temperature_2m_max,temperature_2m_min' +
    `&timezone=auto&forecast_days=${JOURS_PREVUS + 1}`;

const {VERTICAL, HORIZONTAL} = Clutter.Orientation;
const {START, CENTER, END} = Clutter.ActorAlign;

Gio._promisify(Soup.Session.prototype, 'send_and_read_async');
Gio._promisify(Gio.Subprocess.prototype, 'communicate_utf8_async');

let lecteurs = null;

const lire = chemin => new TextDecoder().decode(GLib.file_get_contents(chemin)[1]);

function lireAccent() {
    try {
        return JSON.parse(lire(FICHIER_COULEURS)).clair ?? ACCENT;
    } catch {
        return ACCENT;
    }
}

function trouverSonde(nom) {
    for (let i = 0; i < 32; i++) {
        const dossier = `/sys/class/hwmon/hwmon${i}`;
        try {
            if (lire(`${dossier}/name`).trim() === nom)
                return `${dossier}/temp1_input`;
        } catch {}
    }
    return null;
}

function decrireCiel(code, nuit = false) {
    const [, nom, icone] = CIELS.find(([maximum]) => code <= maximum) ?? CIELS.at(-1);
    const suffixe = nuit && ['clear', 'few-clouds'].includes(icone) ? '-night' : '';
    return {nom, icone: `weather-${icone}${suffixe}-symbolic`};
}

function boite(orientation, proprietes, ...enfants) {
    const conteneur = new St.BoxLayout({orientation, ...proprietes});
    enfants.forEach(enfant => conteneur.add_child(enfant));
    return conteneur;
}

const creerTuile = (largeur, espacement, ...enfants) => boite(VERTICAL, {
    style_class: 'switcher-list',
    style: `width: ${largeur}px; padding: ${MARGE_INTERIEURE}px; spacing: ${espacement}px;`,
}, ...enfants);

const tuile = (...enfants) => creerTuile(LARGEUR, 14, ...enfants);

const titre = text => new St.Label({text, style: 'font-weight: bold; font-size: 12pt;'});

export class Tableau {
    constructor() {
        this._sonde = trouverSonde('k10temp');
        this._prochaineMeteo = 0;
        this._reseau = new Soup.Session({timeout: 15});
        this._annulation = new Gio.Cancellable();
        this._cartes = new Map();

        const colonne = (x_align, ...tuiles) => boite(VERTICAL,
            {x_align, y_align: CENTER, x_expand: true, y_expand: true, style: `spacing: ${ECART}px;`}, ...tuiles);
        this._calque = new St.Widget({layout_manager: new Clutter.BinLayout(), visible: false});
        this._calque.add_child(colonne(START, this._creerHorloge(), this._creerMeteo()));
        this._calque.add_child(colonne(END, this._creerMusique(), this._creerTemperatures()));
        global.window_group.add_child(this._calque);

        global.display.connectObject(
            'restacked', () => this._empiler(),
            'workareas-changed', () => this._cadrer(), this._calque);
        global.workspace_manager.connectObject('active-workspace-changed', () => this._basculer(), this._calque);
        this._empiler();
        this._cadrer();
        this._basculer();
    }

    destroy() {
        this._cacher();
        this._annulation.cancel();
        this._calque.destroy();
    }

    _creerHorloge() {
        const chiffres = () => new St.Label({x_align: CENTER, style: 'font-size: 76pt; font-weight: 800;'});
        this._heures = chiffres();
        this._minutes = chiffres();
        this._date = new St.Label({x_align: CENTER, style: 'font-size: 13pt; font-weight: bold;'});
        return tuile(boite(VERTICAL, {x_align: CENTER}, this._heures, this._minutes), this._date);
    }

    _creerMeteo() {
        this._icone = new St.Icon({icon_size: 64, icon_name: 'weather-overcast-symbolic'});
        this._degres = new St.Label({y_align: CENTER, style: 'font-size: 32pt; font-weight: 800;'});
        this._ciel = titre('Météo en attente');
        this._details = new St.Label();
        this._previsions = boite(HORIZONTAL, {x_expand: true});
        return tuile(
            boite(HORIZONTAL, {style: 'spacing: 16px;'}, this._icone, this._degres,
                boite(VERTICAL, {y_align: CENTER, x_expand: true}, this._ciel, new St.Label({text: METEO.ville}))),
            this._details, this._previsions);
    }

    _creerTemperatures() {
        const degres = () => new St.Label({text: '–', style: 'font-size: 20pt; font-weight: 800;'});
        const petite = (valeur, nom) => creerTuile(LARGEUR_PETITE, 0, valeur,
            new St.Label({text: nom, style: 'color: rgba(255, 255, 255, 0.7);'}));
        this._processeur = degres();
        this._carteGraphique = degres();
        return boite(HORIZONTAL, {style: `spacing: ${ECART}px;`},
            petite(this._processeur, 'CPU'), petite(this._carteGraphique, 'GPU'));
    }

    _creerMusique() {
        lecteurs ??= new MprisSource();
        this._musique = tuile();
        this._musique.hide();
        lecteurs.connectObject(
            'player-added', (_source, lecteur) => this._ajouterLecteur(lecteur),
            'player-removed', (_source, lecteur) => this._retirerLecteur(lecteur), this._calque);
        lecteurs.players.forEach(lecteur => this._ajouterLecteur(lecteur));
        return this._musique;
    }

    _ajouterLecteur(lecteur) {
        const carte = new MediaMessage(lecteur);
        carte.style = 'background-color: transparent; padding: 0;';
        this._cartes.set(lecteur, carte);
        this._musique.add_child(carte);
        this._musique.show();
    }

    _retirerLecteur(lecteur) {
        this._cartes.get(lecteur)?.destroy();
        this._cartes.delete(lecteur);
        this._musique.visible = this._cartes.size > 0;
    }

    _empiler() {
        const bureau = global.window_group.get_children()
            .findLast(acteur => acteur.meta_window?.get_window_type() === Meta.WindowType.DESKTOP);
        global.window_group.set_child_above_sibling(this._calque, bureau ?? Main.layoutManager._backgroundGroup);
    }

    _cadrer() {
        const aire = Main.layoutManager.getWorkAreaForMonitor(Main.layoutManager.primaryIndex);
        this._calque.set_position(aire.x + BORD, aire.y + BORD);
        this._calque.set_size(aire.width - 2 * BORD, aire.height - 2 * BORD);
    }

    _basculer() {
        if (global.workspace_manager.get_active_workspace_index() === ESPACE_TABLEAU - 1)
            this._montrer();
        else
            this._cacher();
    }

    _montrer() {
        if (this._minuterie)
            return;
        this._empiler();
        this._actualiser();
        this._minuterie = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, SECONDES_ENTRE_MESURES, () => {
            this._actualiser();
            return GLib.SOURCE_CONTINUE;
        });
        this._calque.opacity = 0;
        this._calque.show();
        this._calque.ease({opacity: 255, delay: 250, duration: 200, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
    }

    _cacher() {
        if (this._minuterie)
            GLib.source_remove(this._minuterie);
        this._minuterie = null;
        this._calque.remove_all_transitions();
        this._calque.hide();
    }

    _actualiser() {
        this._actualiserHorloge();
        this._actualiserProcesseur();
        this._actualiserCarteGraphique().catch(erreur => this._signaler(erreur));
        this._actualiserMeteo().catch(erreur => this._signaler(erreur));
    }

    _signaler(erreur) {
        if (!this._annulation.is_cancelled())
            console.warn(`mes-espaces (tableau) : ${erreur.message}`);
    }

    _actualiserHorloge() {
        const maintenant = GLib.DateTime.new_now_local();
        this._heures.text = maintenant.format('%H');
        this._minutes.text = maintenant.format('%M');
        this._minutes.style = `font-size: 76pt; font-weight: 800; color: ${lireAccent()};`;
        this._date.text = maintenant.format('%A %-d %B');
    }

    _actualiserProcesseur() {
        if (this._sonde)
            this._processeur.text = `${Math.round(Number(lire(this._sonde)) / 1000)}°`;
    }

    async _actualiserCarteGraphique() {
        if (!GLib.find_program_in_path('nvidia-smi'))
            return;
        const processus = Gio.Subprocess.new(
            ['nvidia-smi', '--query-gpu=temperature.gpu', '--format=csv,noheader,nounits'],
            Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
        const [sortie] = await processus.communicate_utf8_async(null, this._annulation);
        if (processus.get_successful())
            this._carteGraphique.text = `${parseInt(sortie)}°`;
    }

    async _actualiserMeteo() {
        if (Date.now() < this._prochaineMeteo)
            return;
        this._prochaineMeteo = Date.now() + MS_AVANT_REESSAI;
        const requete = Soup.Message.new('GET', ADRESSE_METEO);
        const reponse = await this._reseau.send_and_read_async(requete, GLib.PRIORITY_DEFAULT, this._annulation);
        if (requete.get_status() !== Soup.Status.OK)
            throw new Error(`météo : réponse ${requete.get_status()}`);
        this._afficherMeteo(JSON.parse(new TextDecoder().decode(reponse.get_data())));
        this._prochaineMeteo = Date.now() + MS_ENTRE_METEOS;
    }

    _afficherMeteo({current: actuel, daily: jours}) {
        const {nom, icone} = decrireCiel(actuel.weather_code, !actuel.is_day);
        this._icone.icon_name = icone;
        this._degres.text = `${Math.round(actuel.temperature_2m)}°`;
        this._ciel.text = nom;
        this._details.text = `Ressenti ${Math.round(actuel.apparent_temperature)}°   ` +
            `Vent ${Math.round(actuel.wind_speed_10m)} km/h   Hum. ${actuel.relative_humidity_2m} %`;

        this._previsions.destroy_all_children();
        for (let i = 1; i <= JOURS_PREVUS; i++) {
            const jour = GLib.DateTime.new_from_iso8601(`${jours.time[i]}T12:00:00Z`, null).format('%a');
            const [haut, bas] = [jours.temperature_2m_max[i], jours.temperature_2m_min[i]].map(Math.round);
            this._previsions.add_child(boite(VERTICAL, {x_expand: true, style: 'spacing: 6px;'},
                new St.Label({text: jour, x_align: CENTER}),
                new St.Icon({icon_name: decrireCiel(jours.weather_code[i]).icone, icon_size: 28, x_align: CENTER}),
                new St.Label({text: `${haut}° / ${bas}°`, x_align: CENTER, style: 'font-weight: bold;'})));
        }
    }
}
