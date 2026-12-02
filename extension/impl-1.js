import GObject from 'gi://GObject';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import St from 'gi://St';
import Clutter from 'gi://Clutter';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

const CSWAP_BIN = GLib.get_home_dir() + '/.local/bin/cswap';
const CSWAP_DATA = GLib.get_home_dir() + '/.local/share/claude-swap';
const USAGE_FILE = CSWAP_DATA + '/cache/usage.json';
const SEQ_FILE = CSWAP_DATA + '/sequence.json';
const POLL_SECONDS = 300;    // chi dung khi daemon tat: tu doc thay daemon
const STALE_SECONDS = 600;   // qua moc nay thi vong tron chuyen xam: so dang cu
const AUTO_UNIT = 'cswap-auto.service';
const RING_SIZE = 20;
const TRACK_WIDTH = 88;
const BAR_HEIGHT = 6;

const COLOR_OK = '#5fb86a';
const COLOR_WARN = '#e0a940';
const COLOR_CRIT = '#e5533f';
const COLOR_TRACK_RING = 'rgba(255,255,255,0.22)';
const COLOR_TRACK_BAR = 'rgba(128,128,128,0.35)';

function headroom(acc) {
    const u = acc.usage || {};
    const vals = [
        u.fiveHour ? u.fiveHour.pct : null,
        u.sevenDay ? u.sevenDay.pct : null,
    ].filter(v => v !== null && v !== undefined);
    if (vals.length === 0)
        return -1;                       // API key: khong co han muc -> xep cuoi
    return 100 - Math.max(...vals);
}

function ageText(accounts) {
    const ages = accounts
        .map(a => a.usageAgeSeconds)
        .filter(v => typeof v === 'number');
    if (ages.length === 0)
        return '';
    const secs = Math.round(Math.min(...ages));
    if (secs < 60)
        return 'vừa xong';
    if (secs < 3600)
        return Math.round(secs / 60) + ' phút trước';
    return Math.round(secs / 3600) + ' giờ trước';
}

function colorFor(pct) {
    if (pct === null || pct === undefined)
        return '#9a9894';
    if (pct >= 100)
        return COLOR_CRIT;
    if (pct >= 85)
        return COLOR_WARN;
    return COLOR_OK;
}

function hexToRgb01(hex) {
    const n = parseInt(hex.replace('#', ''), 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function bestPct(usage) {
    if (!usage)
        return null;
    const five = usage.fiveHour ? usage.fiveHour.pct : null;
    const seven = usage.sevenDay ? usage.sevenDay.pct : null;
    const vals = [five, seven].filter(v => v !== null && v !== undefined);
    if (vals.length === 0)
        return null;
    return Math.max(...vals);
}

class Ring extends St.DrawingArea {
    static {
        GObject.registerClass(this);
    }

    _init(size) {
        super._init({width: size, height: size});
        this._pct = null;
    }

    setPct(pct) {
        this._pct = pct;
        this.queue_repaint();
    }

    vfunc_repaint() {
        const cr = this.get_context();
        const size = RING_SIZE;
        const cx = size / 2;
        const cy = size / 2;
        const radius = size / 2 - 1.6;
        const lineWidth = 1.8;

        cr.setLineWidth(lineWidth);
        cr.setLineCap(0);

        // Neutral mid-gray at moderate alpha reads on both a light and a
        // dark panel; theme-based foreground-color lookup didn't adapt
        // reliably here, so a fixed color that works on both is safer.
        cr.setSourceRGBA(0.5, 0.5, 0.5, 0.55);
        cr.arc(cx, cy, radius, 0, 2 * Math.PI);
        cr.stroke();

        if (this._pct !== null) {
            const [r, g, b] = hexToRgb01(colorFor(this._pct));
            cr.setSourceRGBA(r, g, b, 1);
            const start = -Math.PI / 2;
            const frac = Math.min(Math.max(this._pct, 0), 100) / 100;
            const end = start + 2 * Math.PI * frac;
            cr.arc(cx, cy, radius, start, end);
            cr.stroke();
        }

        cr.$dispose();
    }
}

class Indicator extends PanelMenu.Button {
    static {
        GObject.registerClass(this);
    }

    _init(extensionPath) {
        super._init(0.0, 'cswap Indicator', false);

        const holder = new St.Widget({
            layout_manager: new Clutter.BinLayout(),
            width: RING_SIZE,
            height: RING_SIZE,
            y_align: Clutter.ActorAlign.CENTER,
        });

        this._ring = new Ring(RING_SIZE);
        this._ring.set_x_align(Clutter.ActorAlign.CENTER);
        this._ring.set_y_align(Clutter.ActorAlign.CENTER);

        this._icon = new St.Icon({
            gicon: Gio.icon_new_for_string(extensionPath + '/icon.svg'),
            icon_size: 11,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });

        holder.add_child(this._ring);
        holder.add_child(this._icon);

        const box = new St.BoxLayout({style_class: 'panel-status-menu-box'});
        box.add_child(holder);
        this.add_child(box);

        this._accounts = [];
        this._timeoutId = null;
        this._pollId = null;
        this._cancellable = new Gio.Cancellable();

        this.menu.connect('open-state-changed', (menu, open) => {
            if (open)
                this._refresh();
        });

        // Khong co nhip chay nen: chi doc du lieu khi popup duoc mo
        // (open-state-changed o tren) va mot lan duy nhat luc nap tien ich.
        this._usageMonitor = null;
        this._watchUsageFile();
        this._updateRingFromFiles();
        this._refresh();
    }

    _readJsonFile(path) {
        try {
            const [ok, bytes] = GLib.file_get_contents(path);
            if (!ok)
                return null;
            return JSON.parse(new TextDecoder().decode(bytes));
        } catch (e) {
            return null;
        }
    }

    // Vong tron lay tu file cswap ghi san: khong goi `cswap`, khong sinh
    // tien trinh. File chi doi khi co thu gi do that su doc API (daemon
    // cswap-auto, hoac chinh `cswap list` luc mo popup).
    _updateRingFromFiles() {
        const usage = this._readJsonFile(USAGE_FILE);
        const seq = this._readJsonFile(SEQ_FILE);
        if (!usage || !seq)
            return;
        const num = String(seq.activeAccountNumber);
        const entry = (usage.accounts || {})[num];
        const good = entry ? entry.lastGood : null;
        if (!good) {
            this._ring.setPct(null);
            return;
        }
        const vals = [
            good.five_hour ? good.five_hour.pct : null,
            good.seven_day ? good.seven_day.pct : null,
        ].filter(v => v !== null && v !== undefined);
        this._ring.setPct(vals.length ? Math.max(...vals) : null);
        this._armStaleTimer();
    }

    _watchUsageFile() {
        try {
            this._usageMonitor = Gio.File.new_for_path(USAGE_FILE)
                .monitor_file(Gio.FileMonitorFlags.NONE, null);
            this._usageMonitor.connect('changed', () => this._updateRingFromFiles());
        } catch (e) {
            this._usageMonitor = null;
        }
    }

    // Daemon bat -> no da ghi usage.json deu dan, FileMonitor lo phan con lai,
    // tien ich khong can chay gi. Daemon tat -> khong ai ghi file nua, nen
    // tien ich tu doc theo nhip de vong tron con song.
    _applyPollPolicy() {
        if (this._autoOn) {
            if (this._pollId) {
                GLib.source_remove(this._pollId);
                this._pollId = null;
            }
            return;
        }
        if (this._pollId)
            return;
        this._pollId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, POLL_SECONDS, () => {
            this._refresh();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _armStaleTimer() {
        if (this._timeoutId) {
            GLib.source_remove(this._timeoutId);
            this._timeoutId = null;
        }
        // Hen gio thuan tuy trong tien trinh gnome-shell: khong chay lenh nao,
        // chi chuyen vong tron ve xam de panel khong hien so da cu.
        this._timeoutId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, STALE_SECONDS, () => {
            this._timeoutId = null;
            this._ring.setPct(null);
            return GLib.SOURCE_REMOVE;
        });
    }

    _runCswap(args, onDone) {
        this._runProc([CSWAP_BIN, ...args], onDone);
    }

    _runProc(argv, onDone) {
        try {
            const proc = Gio.Subprocess.new(
                argv,
                Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE
            );
            proc.communicate_utf8_async(null, this._cancellable, (p, res) => {
                try {
                    const [, stdout] = p.communicate_utf8_finish(res);
                    onDone(stdout);
                } catch (e) {
                    onDone(null);
                }
            });
        } catch (e) {
            onDone(null);
        }
    }

    _refreshAutoState(onDone) {
        this._runProc(['systemctl', '--user', 'is-active', AUTO_UNIT], stdout => {
            // is-active tra ve exit code != 0 khi dung, nhung stdout van co chu.
            const on = (stdout || '').trim() === 'active';
            const changed = on !== this._autoOn;
            this._autoOn = on;
            this._applyPollPolicy();
            // Chi ve lai khi trang thai thuc su doi: tranh dung menu hai lan
            // moi chu ky refresh.
            if (onDone && changed)
                onDone();
        });
    }

    _toggleAuto(wanted) {
        const verb = wanted ? 'enable' : 'disable';
        this._runProc(['systemctl', '--user', verb, '--now', AUTO_UNIT], () => {
            this._refreshAutoState(() => this._render());
        });
    }

    _refresh() {
        this._refreshAutoState(() => this._render());
        this._runCswap(['list', '--json'], stdout => {
            if (!stdout)
                return;
            try {
                const data = JSON.parse(stdout);
                this._accounts = data.accounts || [];
                this._render();
                this._armStaleTimer();
            } catch (e) {
                // ignore malformed output
            }
        });
    }

    _makeBar(tag, pct, countdown, warn) {
        const row = new St.BoxLayout({style_class: 'cswap-row'});

        const tagLabel = new St.Label({text: tag, style_class: 'cswap-tag', y_align: Clutter.ActorAlign.CENTER});

        // Manual (fixed) positioning on purpose: BinLayout's alignment was
        // unreliable for this fill-within-track effect, so track and fill
        // are placed with explicit set_position/set_size instead of relying
        // on x_align, which guarantees both pin to the left edge.
        // x_expand: false la bat buoc. Khong co no, BoxLayout dem phan chieu
        // rong con thua cua hang do vao thanh, nen hang nao chu ngan hon thi
        // thanh dai ra -> hai hang 5h/7d dai ngan khac nhau, khong so sanh duoc.
        const trackHolder = new Clutter.Actor({
            width: TRACK_WIDTH,
            height: BAR_HEIGHT,
            x_expand: false,
            x_align: Clutter.ActorAlign.START,
            y_align: Clutter.ActorAlign.CENTER,
        });

        const track = new St.Widget();
        track.set_size(TRACK_WIDTH, BAR_HEIGHT);
        track.set_position(0, 0);
        track.set_style(`background-color: ${COLOR_TRACK_BAR}; border-radius: ${BAR_HEIGHT / 2}px;`);

        // Bo tron ca hai dau: mot phan tram van phai thay duoc, nen chieu rong
        // toi thieu bang dung duong kinh cua dau bo tron.
        let fillWidth = pct === null ? 0 : Math.round(TRACK_WIDTH * Math.min(Math.max(pct, 0), 100) / 100);
        if (pct !== null && pct > 0)
            fillWidth = Math.max(fillWidth, BAR_HEIGHT);
        const fill = new St.Widget();
        fill.set_size(Math.max(fillWidth, 0), BAR_HEIGHT);
        fill.set_position(0, 0);
        fill.set_style(`background-color: ${colorFor(pct)}; border-radius: ${BAR_HEIGHT / 2}px;`);

        trackHolder.add_child(track);
        trackHolder.add_child(fill);

        const pctLabel = new St.Label({
            text: pct === null ? '—' : Math.round(pct) + '%',
            style_class: 'cswap-pct',
            y_align: Clutter.ActorAlign.CENTER,
        });

        row.add_child(tagLabel);
        row.add_child(trackHolder);
        row.add_child(pctLabel);

        const left = countdown ? countdown.replace(/\s+/g, '') : '';
        const resetLabel = new St.Label({
            text: left ? '\u00b7 ' + left : '',
            style_class: 'cswap-reset',
            y_align: Clutter.ActorAlign.CENTER,
        });
        if (left && pct !== null && pct >= 100)
            resetLabel.set_style(`color: ${COLOR_CRIT};`);
        row.add_child(resetLabel);

        if (warn) {
            const warnLabel = new St.Label({
                text: '\u25b2',
                style_class: 'cswap-warn',
                y_align: Clutter.ActorAlign.CENTER,
            });
            row.add_child(warnLabel);
        }

        // O trong cuoi hang: no nhan het phan chieu rong thua, nho vay moi
        // phan tu truoc no giu dung kich thuoc tu nhien.
        row.add_child(new St.Widget({x_expand: true}));

        return row;
    }

    _render() {
        const active = this._accounts.find(a => a.active);
        this._ring.setPct(active ? bestPct(active.usage) : null);

        this.menu.removeAll();

        if (this._accounts.length === 0) {
            const item = new PopupMenu.PopupMenuItem('Không có account nào trong cswap');
            item.setSensitive(false);
            this.menu.addMenuItem(item);
            return;
        }

        // Thoang nhat len dau; API key (khong co han muc) xuong cuoi.
        const ordered = this._accounts.slice().sort((a, b) => headroom(b) - headroom(a));

        for (const acc of ordered) {
            const item = new PopupMenu.PopupBaseMenuItem({reactive: true, can_focus: true});
            const col = new St.BoxLayout({
                vertical: true,
                style_class: acc.active ? 'cswap-account cswap-account-active' : 'cswap-account',
                x_expand: true,
            });

            const TOKEN_SUFFIX = '@token.local';
            const title = acc.email && acc.email.endsWith(TOKEN_SUFFIX)
                ? acc.email.slice(0, -TOKEN_SUFFIX.length)
                : acc.email;
            col.add_child(new St.Label({text: title, style_class: 'cswap-email'}));

            const fiveUsage = acc.usage && acc.usage.fiveHour ? acc.usage.fiveHour : null;
            const sevenUsage = acc.usage && acc.usage.sevenDay ? acc.usage.sevenDay : null;
            const noQuota = !fiveUsage && !sevenUsage;

            let org = acc.organizationName || '';
            if (org && acc.email && org.startsWith(acc.email))
                org = 'cá nhân';
            if (noQuota)
                org = 'không theo dõi hạn mức';

            const badge = noQuota
                ? 'API'
                : (acc.plan && acc.plan.label ? acc.plan.label : '');

            const subRow = new St.BoxLayout({style_class: 'cswap-subrow', x_expand: true});
            subRow.add_child(new St.Label({
                text: org,
                style_class: 'cswap-sub',
                x_expand: true,
                y_align: Clutter.ActorAlign.CENTER,
            }));
            if (badge) {
                subRow.add_child(new St.Label({
                    text: badge,
                    style_class: 'cswap-badge',
                    y_align: Clutter.ActorAlign.CENTER,
                }));
            }
            col.add_child(subRow);

            if (!noQuota) {
                col.add_child(this._makeBar('5h', fiveUsage ? fiveUsage.pct : null,
                                            fiveUsage ? fiveUsage.countdown : null,
                                            false));
                col.add_child(this._makeBar('7d', sevenUsage ? sevenUsage.pct : null,
                                            sevenUsage ? sevenUsage.countdown : null,
                                            sevenUsage ? sevenUsage.willLastToReset === false : false));
            }

            item.add_child(col);
            item.connect('activate', () => {
                this._runCswap(['switch', String(acc.number)], () => this._refresh());
            });
            this.menu.addMenuItem(item);
        }

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        const autoItem = new PopupMenu.PopupSwitchMenuItem(
            'T\u1ef1 chuy\u1ec3n t\u00e0i kho\u1ea3n', !!this._autoOn);
        autoItem.connect('toggled', (_item, state) => this._toggleAuto(state));
        this.menu.addMenuItem(autoItem);

        const refreshItem = new PopupMenu.PopupBaseMenuItem({reactive: true, can_focus: true});
        const footerRow = new St.BoxLayout({style_class: 'cswap-footer', x_expand: true});
        footerRow.add_child(new St.Label({
            text: '\u21bb  Làm mới',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        }));
        const age = ageText(this._accounts);
        if (age) {
            footerRow.add_child(new St.Label({
                text: age,
                style_class: 'cswap-age',
                y_align: Clutter.ActorAlign.CENTER,
            }));
        }
        refreshItem.add_child(footerRow);
        refreshItem.connect('activate', () => this._refresh());
        this.menu.addMenuItem(refreshItem);
    }

    destroy() {
        if (this._pollId) {
            GLib.source_remove(this._pollId);
            this._pollId = null;
        }
        if (this._usageMonitor) {
            this._usageMonitor.cancel();
            this._usageMonitor = null;
        }
        if (this._timeoutId) {
            GLib.source_remove(this._timeoutId);
            this._timeoutId = null;
        }
        this._cancellable.cancel();
        super.destroy();
    }
}

// Phan than cua tien ich. extension.js chi la loader: no nap DUNG file nay
// theo ten ghi trong build.json. Doi ten file = GNOME buoc phai nap lai code,
// khong can dang xuat.
export const BUILD = 'impl-1';

export class Impl {
    constructor(ext) {
        this._ext = ext;
    }

    enable() {
        log(`CSWAPDBG enable() start [${BUILD}]`);
        try {
            this._indicator = new Indicator(this._ext.path);
            Main.panel.addToStatusArea(this._ext.uuid, this._indicator);
            log('CSWAPDBG enable() done, added to status area');
        } catch (e) {
            log('CSWAPDBG enable() FAILED: ' + e + '\n' + e.stack);
        }
    }

    disable() {
        log('CSWAPDBG disable()');
        this._indicator?.destroy();
        this._indicator = null;
    }
}
