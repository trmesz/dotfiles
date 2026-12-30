import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import NM from 'gi://NM';
import Pango from 'gi://Pango';
import St from 'gi://St';
import UPower from 'gi://UPowerGlib';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as Volume from 'resource:///org/gnome/shell/ui/status/volume.js';

const COULEURS = {perf: '#89b4fa', reseau: '#a6e3a1', son: '#fab387', batterie: '#cba6f7'};
const INTERVALLE = 3; // secondes entre deux mesures

const texte = couleur => {
    const etiquette = new St.Label({
        y_align: Clutter.ActorAlign.CENTER,
        style: `color: ${couleur}; padding: 0 4px;`,
    });
    // jamais de « … » : une valeur coupée ne sert à rien
    etiquette.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
    return etiquette;
};

// « DualSense Wireless Controller » -> « DualSense », « Logitech G502 X PLUS » -> « G502 X PLUS »
function nomCourt(modele) {
    // familles de manettes : un seul nom, quel que soit le modèle exact
    const famille = ['Xbox', 'DualSense', 'DualShock']
        .find(f => new RegExp(f, 'i').test(modele ?? ''));
    if (famille)
        return famille;
    if (/^(wireless )?controller$/i.test(modele ?? ''))
        return 'Manette';
    const nom = (modele ?? '')
        .replace(/^(Logitech|Sony|Microsoft|Razer|Corsair|SteelSeries)\s+/i, '')
        .replace(/(\s+(Wireless|Bluetooth|Gaming|Controller|Mouse|Keyboard|Headset))+$/i, '')
        .replace(/\s+PLUS\b/i, '+')
        .trim() || 'Périphérique';
    return nom.length > 16 ? `${nom.slice(0, 15)}…` : nom;
}

const lire = chemin =>
    new TextDecoder().decode(GLib.file_get_contents(chemin)[1]);

// Capteur de température du processeur (AMD : k10temp, Intel : coretemp)
function capteurCpu() {
    for (let i = 0; i < 32; i++) {
        const dossier = `/sys/class/hwmon/hwmon${i}`;
        try {
            if (['k10temp', 'coretemp'].includes(lire(`${dossier}/name`).trim()))
                return `${dossier}/temp1_input`;
        } catch {}
    }
    return null;
}

export default class InfosBarre extends Extension {
    enable() {
        this._annulation = new Gio.Cancellable();
        this._cpuAvant = null;
        this._gpu = '';
        this._capteur = capteurCpu();

        // Un seul bloc (appareils puis performances) : rien ne peut s'intercaler
        this._bouton = new PanelMenu.Button(0.0, 'Infos', true);
        const groupe = new St.BoxLayout();
        this._boiteBatteries = new St.BoxLayout();
        this._perf = texte(COULEURS.perf);
        this._perf.style += ' margin-left: 16px;';
        groupe.add_child(this._boiteBatteries);
        groupe.add_child(this._perf);
        this._bouton.add_child(groupe);
        Main.panel.addToStatusArea(this.uuid, this._bouton, 0, 'right');
        this._placer();
        Main.panel._rightBox.connectObject('child-added', () => this._placer(), this);
        this._mesurer();
        this._minuteur = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, INTERVALLE, () => {
            this._mesurer();
            return GLib.SOURCE_CONTINUE;
        });

        // Batterie des périphériques sans fil : un bloc par appareil
        this._batteries = new Map();
        this._upower = UPower.Client.new();
        this._upower.connectObject(
            'device-added', (_c, appareil) => this._ajouterBatterie(appareil),
            'device-removed', (_c, chemin) => this._retirerBatterie(chemin), this);
        for (const appareil of this._upower.get_devices())
            this._ajouterBatterie(appareil);

        // Les icônes réseau et son sont créées un peu après le démarrage
        let essais = 0;
        this._attente = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 500, () => {
            const qs = Main.panel.statusArea.quickSettings;
            if (qs?._volumeOutput && qs._network !== undefined) {
                this._ajouterSon(qs._volumeOutput);
                if (qs._network)
                    this._ajouterReseau(qs._network);
            } else if (++essais < 20) {
                return GLib.SOURCE_CONTINUE;
            }
            this._attente = null;
            return GLib.SOURCE_REMOVE;
        });
    }

    // juste avant le son, le réseau et l'alimentation
    _placer() {
        const reglages = Main.panel.statusArea.quickSettings?.container;
        const boite = Main.panel._rightBox;
        if (this._bouton && reglages?.get_parent() === boite)
            boite.set_child_below_sibling(this._bouton.container, reglages);
    }

    _mesurer() {
        const c = lire('/proc/stat').split('\n')[0].trim().split(/\s+/).slice(1, 9).map(Number);
        const total = c.reduce((a, b) => a + b, 0);
        const repos = c[3] + c[4];
        let cpu = 0;
        if (this._cpuAvant && total > this._cpuAvant.total)
            cpu = 100 * (1 - (repos - this._cpuAvant.repos) / (total - this._cpuAvant.total));
        this._cpuAvant = {total, repos};

        const memoire = lire('/proc/meminfo');
        const champ = nom => Number(memoire.match(new RegExp(`^${nom}:\\s+(\\d+)`, 'm'))[1]);
        const ram = 100 * (1 - champ('MemAvailable') / champ('MemTotal'));

        const temperature = this._capteur
            ? ` ${Math.round(Number(lire(this._capteur)) / 1000)}°` : '';

        this._perf.text = `CPU ${Math.round(cpu)}%${temperature}  RAM ${Math.round(ram)}%${this._gpu}`;
        this._mesurerGpu();
    }

    _mesurerGpu() {
        if (!GLib.find_program_in_path('nvidia-smi'))
            return;
        const processus = Gio.Subprocess.new(
            ['nvidia-smi', '--query-gpu=utilization.gpu,temperature.gpu', '--format=csv,noheader,nounits'],
            Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
        processus.communicate_utf8_async(null, this._annulation, (p, resultat) => {
            try {
                const [, sortie] = p.communicate_utf8_finish(resultat);
                const [usage, temperature] = sortie.split('\n')[0].split(',').map(v => v.trim());
                if (p.get_successful())
                    this._gpu = `  GPU ${usage}% ${temperature}°`;
            } catch (e) {
                if (!e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                    console.warn(`Infos barre (GPU) : ${e.message}`);
            }
        });
    }

    _ajouterBatterie(appareil) {
        // ni la batterie de l'ordinateur ni le secteur
        if (appareil.power_supply || appareil.kind === UPower.DeviceKind.LINE_POWER)
            return;
        const chemin = appareil.get_object_path();
        if (this._batteries.has(chemin))
            return;
        const bloc = new St.BoxLayout({style: 'margin-left: 10px;'});
        const icone = new St.Icon({style_class: 'system-status-icon'});
        const etiquette = texte(COULEURS.batterie);
        bloc.add_child(icone);
        bloc.add_child(etiquette);
        this._boiteBatteries.add_child(bloc);

        const afficher = () => {
            bloc.visible = appareil.is_present && appareil.percentage > 0;
            icone.icon_name = appareil.icon_name || 'battery-symbolic';
            this._nommerBatteries();
        };
        this._batteries.set(chemin, {appareil, bloc, etiquette});
        appareil.connectObject('notify', afficher, this);
        afficher();
    }

    // Appareils de même nom : « DualSense 1 », « DualSense 2 »… dans l'ordre de connexion
    _nommerBatteries() {
        const visibles = [...this._batteries.values()].filter(b => b.bloc.visible);
        const noms = visibles.map(b => nomCourt(b.appareil.model));
        const rangs = new Map();
        visibles.forEach(({appareil, etiquette}, i) => {
            const nom = noms[i];
            const rang = (rangs.get(nom) ?? 0) + 1;
            rangs.set(nom, rang);
            const numero = noms.filter(n => n === nom).length > 1 ? ` ${rang}` : '';
            etiquette.text = `${nom}${numero} ${Math.round(appareil.percentage)}%`;
        });
    }

    _retirerBatterie(chemin) {
        const batterie = this._batteries.get(chemin);
        if (!batterie)
            return;
        batterie.appareil.disconnectObject(this);
        batterie.bloc.destroy();
        this._batteries.delete(chemin);
        this._nommerBatteries();
    }

    _ajouterSon(indicateur) {
        this._indicateurSon = indicateur;
        this._son = texte(COULEURS.son);
        indicateur.add_child(this._son);
        this._mixeur = Volume.getMixerControl();
        this._mixeur.connectObject(
            'state-changed', () => this._suivreSortie(),
            'default-sink-changed', () => this._suivreSortie(), this);
        this._suivreSortie();
    }

    _suivreSortie() {
        this._sortie?.disconnectObject(this);
        this._sortie = this._mixeur.get_default_sink();
        this._sortie?.connectObject(
            'notify::volume', () => this._afficherSon(),
            'notify::is-muted', () => this._afficherSon(), this);
        this._afficherSon();
    }

    _afficherSon() {
        if (!this._sortie) {
            this._son.text = '';
            return;
        }
        const pourcent = Math.round(100 * this._sortie.volume / this._mixeur.get_vol_max_norm());
        this._son.text = this._sortie.is_muted ? 'Muet' : `${pourcent}%`;
    }

    _ajouterReseau(indicateur) {
        this._reseau = texte(COULEURS.reseau);
        indicateur.add_child(this._reseau);
        NM.Client.new_async(this._annulation, (_o, resultat) => {
            try {
                this._nm = NM.Client.new_finish(resultat);
            } catch (e) {
                if (!e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                    console.warn(`Infos barre (réseau) : ${e.message}`);
                return;
            }
            this._nm.connectObject('notify::primary-connection', () => this._afficherReseau(), this);
            this._afficherReseau();
        });
    }

    _afficherReseau() {
        const connexion = this._nm.primary_connection;
        if (!connexion)
            this._reseau.text = 'Hors ligne';
        else if (connexion.get_connection_type() === '802-3-ethernet')
            this._reseau.text = 'Ethernet';
        else
            this._reseau.text = connexion.get_id(); // nom du Wi-Fi
    }

    disable() {
        this._annulation.cancel();
        Main.panel._rightBox.disconnectObject(this);
        this._upower?.disconnectObject(this);
        for (const chemin of [...this._batteries.keys()])
            this._retirerBatterie(chemin);
        this._upower = null;
        if (this._minuteur)
            GLib.source_remove(this._minuteur);
        if (this._attente)
            GLib.source_remove(this._attente);
        this._mixeur?.disconnectObject(this);
        this._sortie?.disconnectObject(this);
        this._nm?.disconnectObject(this);
        this._son?.destroy();
        this._reseau?.destroy();
        this._bouton?.destroy();
        this._indicateurSon?._syncIndicatorsVisible();
        this._minuteur = this._attente = this._mixeur = this._sortie = this._nm = null;
        this._boiteBatteries = this._son = this._reseau = this._bouton = this._perf = this._indicateurSon = null;
    }
}
