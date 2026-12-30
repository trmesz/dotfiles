#!/usr/bin/env bash
# Copie la configuration actuelle dans ce dossier et l'enregistre dans git.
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

git add -A
if git diff --cached --quiet; then
  echo "Rien de nouveau à enregistrer."
else
  id=()
  git config user.email >/dev/null || id=(-c user.name="$USER" -c user.email="$USER@localhost")
  git "${id[@]}" commit -q -m "Sauvegarde du $(date '+%F %H:%M')"
  echo "Sauvegarde enregistrée."
fi
