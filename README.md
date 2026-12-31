# Mes dotfiles

- `./sauvegarder.sh` : copie la configuration actuelle ici et l'enregistre dans git.
- `./restaurer.sh` : la remet en place (les anciens fichiers vont dans `~/.dotfiles-anciens`).
- `fichiers.txt` : la liste des fichiers suivis. Les chemins sont relatifs au dossier personnel.

L'apparence (thème, extensions, icônes, terminal, réglages GNOME) est dans un dépôt à part :
https://github.com/trmesz/Violette, à cloner dans `~/Violette-Theme`.

L'extension « Mes espaces » (`mes-espaces@local`) et ses scripts sont ici. Super+Alt+chiffre ouvre :
1 terminaux, 2 Steam, Discord et Claude, 3 Zen, 4 tableau de bord, 5 vitrine, 6 jeu.
Avec l'extension O-tiling, chaque espace s'ouvre en tuiles dans cette même disposition.

Non inclus : mots de passe et clés (`.ssh`, `.gnupg`, `.config/gh`, comptes en ligne)
et les logiciels eux-mêmes.
