// LOADER - file nay khong bao gio sua.
//
// GNOME Shell giu module JS trong bo nho dem: sua extension.js roi tat/bat
// tien ich van chay code cu, phai dang xuat phien moi nap lai (ReloadExtension
// da bi GNOME 50 bo: "deprecated and does not work").
//
// Cach vong: toan bo code that nam o impl-<so>.js, ten ghi trong build.json.
// Doi so = duong dan khac = URI khac -> GNOME buoc phai nap lai.
// Sua giao dien xong chi can:  ./newbuild.sh  roi tat/bat tien ich.

import GLib from 'gi://GLib';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

const FALLBACK = 'impl-1.js';

export default class CswapLoader extends Extension {
    enable() {
        this._alive = true;

        let name = FALLBACK;
        try {
            const [ok, bytes] = GLib.file_get_contents(this.path + '/build.json');
            if (ok)
                name = JSON.parse(new TextDecoder().decode(bytes)).module || FALLBACK;
        } catch (e) {
            // build.json hong hoac thieu -> dung ban du phong
        }

        const uri = this.dir.get_child(name).get_uri();
        log(`CSWAPDBG loader: nap ${name}`);
        import(uri).then(mod => {
            if (!this._alive)
                return;                      // da bi disable truoc khi nap xong
            this._impl = new mod.Impl(this);
            this._impl.enable();
        }).catch(e => {
            log(`CSWAPDBG loader FAILED (${uri}): ${e}`);
        });
    }

    disable() {
        this._alive = false;
        this._impl?.disable();
        this._impl = null;
    }
}
