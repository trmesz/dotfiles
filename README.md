# Mes dotfiles

- `./sauvegarder.sh` : copie la configuration actuelle ici et l'enregistre dans git.
- `./restaurer.sh` : la remet en place (les anciens fichiers vont dans `~/.dotfiles-anciens`).
- `fichiers.txt` : la liste des fichiers suivis. Les chemins sont relatifs au dossier personnel.

L'apparence (thème, extensions, icônes, terminal, réglages GNOME) est dans un dépôt à part :
https://github.com/trmesz/apparence, à cloner dans `~/Apparence`.

Non inclus : mots de passe et clés (`.ssh`, `.gnupg`, `.config/gh`, comptes en ligne)
et les logiciels eux-mêmes.
