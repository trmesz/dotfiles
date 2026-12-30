#!/usr/bin/env bash
# Recopie sur l'écran de connexion : résolution et fréquence, curseur, réglages de souris.
# À lancer SANS sudo : le mot de passe est demandé au moment d'écrire.
# Avec --annuler : revient aux réglages d'Ubuntu.
set -euo pipefail
[ "$(id -u)" -ne 0 ] || { echo "Lance ce script sans sudo."; exit 1; }

ROOT="${ROOT:-}"               # ROOT=/un/dossier : essai sans toucher au système
SUDO=sudo; [ -z "$ROOT" ] || SUDO=
CONF="$ROOT/etc/gdm3/greeter.dconf-defaults"
MON="$ROOT/etc/xdg/monitors.xml"
BEGIN="# >>> dotfiles : ecran de connexion"
END="# <<< dotfiles"

tmp=$(mktemp); trap 'rm -f "$tmp"' EXIT
sed "/^$BEGIN/,/^$END/d" "$CONF" > "$tmp"      # tout sauf notre ancien bloc

if [ "${1:-}" = "--annuler" ]; then
  $SUDO install -m 644 "$tmp" "$CONF"
  $SUDO rm -f "$MON"
  echo "Annulé. Redémarre l'ordinateur."
  exit 0
fi

get() { gsettings get "org.gnome.desktop.$1" "$2"; }
theme=$(get interface cursor-theme | tr -d "'")

# L'écran de connexion ne voit pas les curseurs installés dans ton dossier personnel.
if [ ! -d "/usr/share/icons/$theme/cursors" ]; then
  src=""
  for d in "$HOME/.local/share/icons/$theme" "$HOME/.icons/$theme"; do
    [ -d "$d/cursors" ] && src="$d" && break
  done
  [ -n "$src" ] || { echo "Curseur « $theme » introuvable."; exit 1; }
  $SUDO mkdir -p "$ROOT/usr/share/icons/$theme"
  $SUDO cp -rL --no-preserve=ownership "$src/." "$ROOT/usr/share/icons/$theme/"
fi

cat >> "$tmp" <<BLOCK
$BEGIN
[org/gnome/desktop/interface]
cursor-theme='$theme'
cursor-size=$(get interface cursor-size)
[org/gnome/desktop/peripherals/mouse]
accel-profile=$(get peripherals.mouse accel-profile)
speed=$(get peripherals.mouse speed)
$END
BLOCK

$SUDO install -D -m 644 "$tmp" "$CONF"
$SUDO install -D -m 644 "$HOME/.config/monitors.xml" "$MON"
echo "Fait. Redémarre l'ordinateur pour voir le résultat."
