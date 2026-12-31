// La place de chaque fenêtre. C'est le seul fichier à modifier pour changer la disposition
// (puis se déconnecter et se reconnecter).
//
// espace : 1 = le premier à gauche. L'espace ESPACE_A_LA_DEMANDE n'existe que lorsqu'il sert :
//          il reste le dernier, pour que les autres gardent toujours leur numéro.
// zone   : [x, y, largeur, hauteur], en fractions de l'écran (0.5 = la moitié).

import GLib from 'gi://GLib';

export const MARGE = 8; // pixels entre les fenêtres

export const ESPACE_TABLEAU = 4;

export const METEO = {ville: 'Metz', latitude: 49.12, longitude: 6.18};

// L'espace des notes : créé quand Obsidian ou Telegram s'ouvre (ou par Super+Alt+7), supprimé quand il se vide.
export const ESPACE_A_LA_DEMANDE = 7;

export const ESPACE_JEU = 6;

// Ouvrir les espaces 1, 2, 3 et 5 à chaque ouverture de session (false pour ne rien lancer).
export const OUVRIR_A_LA_CONNEXION = true;

// La place de l'assistant : Claude et OpenCode s'y superposent, on passe de l'un à l'autre
// par le dock ou Alt-Tab.
const ASSISTANT = [0.5, 0.45, 0.5, 0.55];

// La place de ranger, sur l'espace 1 : l'explorateur de fichiers s'y superpose de la même façon.
const FICHIERS = [0.6, 0.5, 0.4, 0.5];

// Placées à chaque ouverture, qu'on les lance par le raccourci ou à la main.
// aLaDemande : placée quand on l'ouvre, mais jamais lancée toute seule.
export const APPLICATIONS = [
    // l'explorateur de fichiers (Nautilus), par-dessus ranger
    {nom: 'fichiers', app: 'org.gnome.Nautilus.desktop', espace: 1, zone: FICHIERS, aLaDemande: true},
    {nom: 'steam', app: 'steam.desktop', titre: /^Steam$/, espace: 2, zone: [0.5, 0, 0.5, 0.45]},
    {nom: 'discord', app: 'com.discordapp.Discord.desktop', titreExclu: /Updater/, espace: 2, zone: [0, 0, 0.5, 1]},
    {nom: 'claude', app: 'com.anthropic.Claude.desktop', espace: 2, zone: ASSISTANT},
    // OpenCode, application de bureau (installée en snap)
    {nom: 'opencode', app: 'opencode_desktop.desktop', espace: 2, zone: ASSISTANT, aLaDemande: true},
    // OpenCode dans un terminal : reconnu à son titre, « OpenCode » ou « OC | … »
    {nom: 'opencode-terminal', app: 'org.gnome.Ptyxis.desktop', titre: /^(OpenCode$|OC \| )/, espace: 2, zone: ASSISTANT, aLaDemande: true},
    {nom: 'obsidian', app: 'obsidian_obsidian.desktop', espace: ESPACE_A_LA_DEMANDE, zone: [0, 0, 0.65, 1], creeLEspace: true},
    {nom: 'telegram', app: 'telegram-desktop_telegram-desktop.desktop', espace: ESPACE_A_LA_DEMANDE, zone: [0.65, 0, 0.35, 1], creeLEspace: true},
];

// Applications sans icône dans le dock : leur icône près de l'horloge suffit.
// Leurs fenêtres disparaissent aussi d'Alt-Tab et de la vue d'ensemble.
export const HORS_DU_DOCK = ['telegram-desktop_telegram-desktop.desktop'];

// Les jeux vont toujours sur l'espace ESPACE_JEU, sans être redimensionnés.
// Reconnus par le nom de leur fenêtre ; les jeux Steam le sont aussi automatiquement.
export const JEUX = /^(cs2|steam_app_\d+)$/;

// Placées à la connexion et avec le raccourci seulement : un navigateur ou un terminal
// ouvert à la main reste là où l'on est.
export const NAVIGATEUR = {
    nom: 'zen', app: 'app.zen_browser.zen.desktop', espace: 3, zone: [0, 0, 1, 1],
    commande: ['flatpak', 'run', 'app.zen_browser.zen'],
    // si Zen était fermé, il rouvre aussi ses anciennes fenêtres : on les range réduites sur cet espace
    rangerLesAutres: true,
    // fenêtre maximisée, à la connexion comme à la main
    maximiser: true,
    // le titre des vraies fenêtres du navigateur : la vidéo en incrustation n'est pas touchée
    fenetrePrincipale: /Zen Browser/,
};

const terminal = (nom, zone, programme, espace = 1) => ({
    nom, zone, espace, app: 'org.gnome.Ptyxis.desktop',
    commande: programme ? ['ptyxis', '-x', programme] : ['ptyxis', '--new-window'],
});

// Un terminal n'affiche que des lignes entières (20 px ici) : cava et les tuyaux ont une hauteur
// multiple de 20, pour que leur dessin touche le bas de la fenêtre. La fenêtre du dessus prend le reste.
// Calculé pour l'écran 2560×1440 et la police 11 : h = (hauteur voulue + MARGE) / 1388.
const BAS_CAVA = 408 / 1388; // 400 px
const BAS_TUYAUX = 688 / 1388; // 680 px

const RANGEE_CAVA = [0, 1 - BAS_CAVA, 0.6, BAS_CAVA];

export const TERMINAUX = [
    terminal('principal', [0, 0, 0.6, 1 - BAS_CAVA]),
    // cava et le lecteur multimédia (~/.local/bin/lecteur) se partagent la même rangée :
    // carre : un carré aussi large que la rangée est haute, à son bout droit
    // resteDuCarre : toute la largeur que ce carré laisse libre
    {...terminal('cava', RANGEE_CAVA, 'cava'), resteDuCarre: true},
    {...terminal('lecteur', RANGEE_CAVA, `${GLib.get_home_dir()}/.local/bin/lecteur`), carre: true},
    terminal('btop', [0.6, 0, 0.4, 0.5], 'btop'),
    terminal('ranger', FICHIERS, 'ranger'),
    // vitrine zen (Super+Alt+5) ; réglages dans ~/.local/bin/vitrine
    ...[['matrix', [0, 0, 0.26, 1]], ['bonsai', [0.26, 0, 0.41, 1]],
        ['horloge', [0.67, 0, 0.33, 1 - BAS_TUYAUX]], ['tuyaux', [0.67, 1 - BAS_TUYAUX, 0.33, BAS_TUYAUX]]]
        .map(([nom, zone]) => terminal(nom, zone, `${GLib.get_home_dir()}/.local/bin/vitrine ${nom}`, 5)),
];
