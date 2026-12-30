# Mes dotfiles (Ubuntu + GNOME)

- `./sauvegarder.sh` : copie la configuration actuelle ici et l'enregistre dans git.
- `./restaurer.sh` : la remet en place (les anciens fichiers vont dans `~/.dotfiles-anciens`).
- `fichiers.txt` : la liste des fichiers suivis. Les chemins sont relatifs au dossier personnel.

Non inclus : mots de passe et clés (`.ssh`, `.gnupg`, `.config/gh`, comptes en ligne),
les icônes (`Tela-circle-purple-dark`, à réinstaller à part) et les logiciels eux-mêmes.
La police JetBrainsMono Nerd Font est retéléchargée par `restaurer.sh`.
