#!/usr/bin/env bash
# Remet la configuration en place. Les fichiers remplacés sont d'abord mis de côté.
# DEST=/un/autre/dossier ./restaurer.sh : essai sur les fichiers seuls, sans toucher à GNOME.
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
  echo "Essai terminé dans $DEST (réglages GNOME et police ignorés)."
  exit 0
fi

# Police de la barre (téléchargée plutôt que stockée dans git)
FONTS="$HOME/.local/share/fonts/JetBrainsMonoNerd"
if [ ! -e "$FONTS/JetBrainsMonoNerdFont-Bold.ttf" ]; then
  tmp=$(mktemp -d)
  curl -fL -o "$tmp/f.tar.xz" https://github.com/ryanoasis/nerd-fonts/releases/download/v3.5.1/JetBrainsMono.tar.xz
  mkdir -p "$FONTS"
  tar -xJf "$tmp/f.tar.xz" -C "$FONTS" --wildcards 'JetBrainsMonoNerdFont-*.ttf'
  rm -rf "$tmp"
  fc-cache -f "$FONTS"
fi

mkdir -p "$OLD"
dconf dump /org/gnome/ > "$OLD/gnome-avant.ini"
dconf load /org/gnome/desktop/interface/  < dconf/interface.ini
dconf load /org/gnome/desktop/background/ < dconf/background.ini
dconf load /org/gnome/shell/extensions/   < dconf/extensions.ini
dconf load /org/gnome/Ptyxis/             < dconf/ptyxis.ini
dconf load /org/gnome/shell/              < dconf/shell.ini
echo "Restauration terminée. Ancienne configuration : $OLD"
echo "Ferme la session puis reconnecte-toi."
