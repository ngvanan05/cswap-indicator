#!/usr/bin/env bash
# Nap lai code tien ich MA KHONG CAN DANG XUAT.
#
# Cach dung: sua file impl-<so>.js dang hien hanh (xem build.json), roi chay:
#     ./newbuild.sh
# Script chep file do sang so ke tiep, tro build.json sang ten moi, rooi tat/bat
# tien ich. Vi duong dan khac nhau nen GNOME khong the dung ban trong bo nho dem.
set -euo pipefail
cd "$(dirname "$0")"

cur=$(python3 -c "import json; print(json.load(open('build.json'))['module'])")
[ -f "$cur" ] || { echo "Khong thay $cur"; exit 1; }
n=${cur#impl-}; n=${n%.js}
next=$((n + 1))

cp "$cur" "impl-$next.js"
sed -i "s/^export const BUILD = .*/export const BUILD = 'impl-$next';/" "impl-$next.js"
python3 -c "import json; json.dump({'module': 'impl-$next.js'}, open('build.json','w'), indent=2)"

# giu 3 ban gan nhat, xoa cac ban cu hon
ls impl-*.js 2>/dev/null | sort -V | head -n -3 | xargs -r rm -f

gnome-extensions disable cswap-indicator@local
sleep 1
gnome-extensions enable cswap-indicator@local
sleep 1

echo "Da chuyen sang impl-$next.js. Kiem chung:"
journalctl --user -b --since "20 seconds ago" | grep -i "CSWAPDBG" | tail -3
