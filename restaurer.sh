#!/usr/bin/env bash
# Remet la configuration en place. Les fichiers remplacés sont d'abord mis de côté.
# DEST=/un/autre/dossier ./restaurer.sh : essai sur les fichiers.
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"
DEST="${DEST:-$HOME}"
OLD="$DEST/.dotfiles-anciens/$(date +%Y%m%d-%H%M%S)"

while IFS= read -r f; do
  [ -e "home/$f" ] || continue
  if [ -e "$DEST/$f" ]; then
    mkdir -p "$OLD"
    (cd "$DEST" && rsync -a --relative "$f" "$OLD/")
  fi
  (cd home && rsync -a --relative "$f" "$DEST/")
done < fichiers.txt

if [ "$DEST" != "$HOME" ]; then
  echo "Essai terminé dans $DEST."
  exit 0
fi

echo "Restauration terminée. Ancienne configuration : $OLD"
echo "Pour l'apparence : voir ~/Violette-Theme (dépôt trmesz/Violette)."
