#!/usr/bin/env bash
# Copie la configuration actuelle dans ce dossier. Lancer ensuite : git add -A && git commit
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"

rm -rf ./home ./dconf
mkdir -p home dconf
while IFS= read -r f; do
  [ -e "$HOME/$f" ] || continue
  (cd "$HOME" && rsync -a --relative --exclude=.git "$f" "$OLDPWD/home/")
done < fichiers.txt

dconf dump /org/gnome/desktop/interface/  > dconf/interface.ini
dconf dump /org/gnome/desktop/background/ > dconf/background.ini
dconf dump /org/gnome/shell/extensions/   > dconf/extensions.ini
dconf dump /org/gnome/Ptyxis/             > dconf/ptyxis.ini
{
  echo '[/]'
  for k in enabled-extensions favorite-apps; do
    v=$(dconf read "/org/gnome/shell/$k")
    [ -n "$v" ] && echo "$k=$v"
  done
} > dconf/shell.ini
echo "Sauvegarde terminée."
