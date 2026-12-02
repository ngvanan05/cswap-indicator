#!/usr/bin/env bash
# Cai cswap Indicator: tien ich GNOME Shell hien usage cua account claude-swap
# dang dung tren top bar, kem menu doi account.
#
# Chay:  ./install.sh
# Go:    ./install.sh --uninstall
set -euo pipefail

UUID="cswap-indicator@local"
EXT_DIR="$HOME/.local/share/gnome-shell/extensions/$UUID"
UNIT_DIR="$HOME/.config/systemd/user"
UNIT="cswap-auto.service"
SRC="$(cd "$(dirname "$0")" && pwd)"

if [ "${1:-}" = "--uninstall" ]; then
    gnome-extensions disable "$UUID" 2>/dev/null || true
    systemctl --user disable --now "$UNIT" 2>/dev/null || true
    rm -rf "$EXT_DIR" "$UNIT_DIR/$UNIT"
    systemctl --user daemon-reload 2>/dev/null || true
    echo "Da go $UUID. Dang xuat/dang nhap lai de GNOME quen han."
    exit 0
fi

command -v gnome-extensions >/dev/null || {
    echo "Khong thay lenh gnome-extensions. Tien ich nay chi chay tren GNOME Shell 45+."; exit 1; }

if ! command -v cswap >/dev/null && [ ! -x "$HOME/.local/bin/cswap" ]; then
    echo "Chua co cswap. Cai truoc:"
    echo "    uv tool install claude-swap"
    echo "roi them account:  cswap add"
    exit 1
fi

mkdir -p "$EXT_DIR" "$UNIT_DIR"
cp "$SRC/extension/"* "$EXT_DIR/"
chmod +x "$EXT_DIR/newbuild.sh"
cp "$SRC/systemd/$UNIT" "$UNIT_DIR/"
systemctl --user daemon-reload

# Tien ich moi copy vao chi duoc GNOME nhin thay sau khi nap lai danh sach.
# Tren Wayland khong co cach nao khac ngoai dang xuat.
if gnome-extensions list 2>/dev/null | grep -qx "$UUID"; then
    gnome-extensions enable "$UUID"
    echo "Xong. Tien ich da bat, nhin len goc phai top bar."
else
    echo "Da chep file xong."
    echo "GNOME chua thay tien ich moi -> DANG XUAT roi dang nhap lai, sau do chay:"
    echo "    gnome-extensions enable $UUID"
fi

echo
echo "Tu dong doi account khi sap het han muc (tuy chon, co the bat trong menu):"
echo "    systemctl --user enable --now $UNIT"
