// SPDX-License-Identifier: GPL-3.0-or-later
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {
    cooldownText, displayLimit, groupColor, isExpired, isLow, isSlotVisible, isSpendOnly, isStale, isUnlimited,
    lowestPercent, meterDescription, migrateLowQuotaMarks, migrateRefreshInterval, modelGroup, nextPairScope,
    orderProviders, panelSlots, pickLowest, providerPolicy, resetText, selectPanelLimits, slotLimits, slotSizes,
    splitHalfArcs, splitRingLayout, updatedAgo, visibleWindows, windowKind, windowKinds,
} from './format.js';
import {providers} from './providers.js';
import {lookupKey} from './secrets.js';

const LOGIN_INTERVAL = 60;
const SIGTERM = 15;
const ADAPTIVE_NAMES_COUNT = 4;
const LOW_RGB = [1.0, 0.64, 0.28];
const EXHAUSTED_RGB = [1.0, 0.48, 0.39];
const TRACK_RGB = [0.57, 0.57, 0.57];
// The colors of splitHalfArcs() roles. 'accent' is the provider or model-group color.
const SPLIT_ROLE_RGB = {track: TRACK_RGB, zero: TRACK_RGB, waiting: TRACK_RGB, low: LOW_RGB, exhausted: EXHAUSTED_RGB};
const DISPLAY_KEYS = [
    'provider-order', 'provider-quota-views', 'overflow-count', 'menu-low-quota-indicator',
    'show-names', 'adaptive-names', 'overflow-lowest', 'compact-spend', 'show-fallback-indicator',
    'quota-policy', 'show-window-tags', 'grayscale-exhausted', 'dash-unlimited-ring', 'low-quota-indicator',
    'low-quota-threshold', 'show-left-suffix', 'show-reset-countdown', 'show-reset-time',
    'show-updated-time', 'show-refresh-errors', 'show-signed-out', 'show-cooldown',
    'show-stale-marker', 'quota-fallback', 'panel-show-logos', 'panel-show-rings', 'panel-show-values',
    'panel-show-spend', 'panel-show-five-hour-tag', 'panel-show-weekly-tag', 'panel-show-monthly-tag',
    'panel-show-model-group', 'panel-ring-size', 'panel-logo-size',
    'menu-show-window-labels', 'menu-show-values', 'menu-show-spend', 'manual-cooldown-seconds',
    ...windowKinds.flatMap(kind => [`panel-show-${kind}`, `menu-show-${kind}`]),
];
const NOT_CHECKED = 'Not checked yet — choose Refresh usage';
// GNOME 48 added orientation to St.BoxLayout, and GNOME 51 removed vertical.
const VERTICAL_BOX_PROPERTIES = St.BoxLayout.find_property('orientation')
    ? {orientation: Clutter.Orientation.VERTICAL}
    : {vertical: true};
const seconds = () => GLib.get_monotonic_time() / 1_000_000;
const secondaryLabel = text => new St.Label({text, opacity: 178, style_class: 'ai-usage-secondary'});

function readOptions(settings) {
    const kinds = prefix => new Set(windowKinds.filter(kind => settings.get_boolean(`${prefix}-show-${kind}`)));
    return {
        panelKinds: kinds('panel'),
        menuKinds: kinds('menu'),
        quotaFallback: settings.get_string('quota-fallback'),
        logos: settings.get_boolean('panel-show-logos'),
        rings: settings.get_boolean('panel-show-rings'),
        values: settings.get_boolean('panel-show-values'),
        spend: settings.get_boolean('panel-show-spend'),
        fiveHourTag: settings.get_boolean('panel-show-five-hour-tag'),
        weeklyTag: settings.get_boolean('panel-show-weekly-tag'),
        monthlyTag: settings.get_boolean('panel-show-monthly-tag'),
        modelGroup: settings.get_boolean('panel-show-model-group'),
        menuLabels: settings.get_boolean('menu-show-window-labels'),
        menuValues: settings.get_boolean('menu-show-values'),
        menuSpend: settings.get_boolean('menu-show-spend'),
        automatic: settings.get_boolean('automatic-refresh'),
        showNames: settings.get_boolean('show-names'),
        adaptiveNames: settings.get_boolean('adaptive-names'),
        overflow: settings.get_boolean('overflow-lowest'),
        compactSpend: settings.get_boolean('compact-spend'),
        emptyIndicator: settings.get_boolean('show-fallback-indicator'),
        policy: settings.get_string('quota-policy'),
        quotaViews: settings.get_value('provider-quota-views').deepUnpack(),
        providerOrder: settings.get_strv('provider-order'),
        overflowCount: settings.get_int('overflow-count'),
        menuLowIndicator: settings.get_boolean('menu-low-quota-indicator'),
        windowTags: settings.get_boolean('show-window-tags'),
        grayscale: settings.get_boolean('grayscale-exhausted'),
        dashUnlimited: settings.get_boolean('dash-unlimited-ring'),
        lowIndicator: settings.get_boolean('low-quota-indicator'),
        lowThreshold: settings.get_int('low-quota-threshold'),
        leftSuffix: settings.get_boolean('show-left-suffix'),
        countdown: settings.get_boolean('show-reset-countdown'),
        clock: settings.get_boolean('show-reset-time'),
        updatedTime: settings.get_boolean('show-updated-time'),
        errors: settings.get_boolean('show-refresh-errors'),
        signedOut: settings.get_boolean('show-signed-out'),
        staleMarker: settings.get_boolean('show-stale-marker'),
        refreshSeconds: settings.get_int('refresh-seconds'),
        ringSize: settings.get_int('panel-ring-size'),
        logoSize: settings.get_int('panel-logo-size'),
    };
}

// One ring with its optional logo, name, and group badge. A split ring shows the 5-hour window
// in its upper half and the weekly window in its lower half, each with its own label.
class MeterSlot {
    constructor(provider, gicon = null) {
        this._provider = provider;
        this._color = provider.color;
        this._split = null;
        this._dashUnlimited = false;
        this.actor = new St.BoxLayout({style_class: 'ai-usage-slot'});
        this._nameLabel = new St.Label({y_align: Clutter.ActorAlign.CENTER});
        this._groupLabel = new St.Label({
            y_align: Clutter.ActorAlign.CENTER,
            style_class: 'ai-usage-group-tag',
        });
        this._valuesBox = new St.BoxLayout({
            style_class: 'ai-usage-paired-values',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._primaryLabel = new St.Label({y_align: Clutter.ActorAlign.CENTER});
        this._separator = new St.Label({
            text: '·',
            style_class: 'ai-usage-pair-separator',
            y_align: Clutter.ActorAlign.CENTER,
            visible: false,
        });
        this._secondaryLabel = new St.Label({y_align: Clutter.ActorAlign.CENTER, visible: false});
        this._valuesBox.add_child(this._primaryLabel);
        this._valuesBox.add_child(this._separator);
        this._valuesBox.add_child(this._secondaryLabel);
        this._dial = new St.Widget({
            style_class: 'ai-usage-dial',
            layout_manager: new Clutter.BinLayout(),
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._ring = new St.DrawingArea({x_expand: true, y_expand: true});
        this._ring.connect('repaint', () => this._draw());
        this._dial.add_child(this._ring);
        if (gicon) {
            this.icon = new St.Icon({
                gicon,
                icon_size: 14,
                x_expand: true,
                y_expand: true,
                x_align: Clutter.ActorAlign.CENTER,
                y_align: Clutter.ActorAlign.CENTER,
            });
            this._dial.add_child(this.icon);
        }
        this.actor.add_child(this._dial);
        this.actor.add_child(this._nameLabel);
        this.actor.add_child(this._groupLabel);
        this.actor.add_child(this._valuesBox);
    }

    update(slot, dashUnlimited, ringSize, logoSize) {
        this.actor.visible = Boolean(slot) && isSlotVisible(slot);
        if (!this.actor.visible)
            return;
        this._split = slot.split ?? null;
        this._dashUnlimited = dashUnlimited;
        this._nameLabel.text = slot.name ?? '';
        this._nameLabel.visible = Boolean(slot.name);
        this._groupLabel.text = slot.groupTag ?? '';
        this._groupLabel.visible = Boolean(slot.groupTag);
        if (this._split) {
            const {upper, lower} = this._split;
            this._updateLabel(this._primaryLabel, upper);
            this._updateLabel(this._secondaryLabel, lower);
            this._separator.visible = Boolean(upper.text && lower.text);
            this._valuesBox.visible = Boolean(upper.text || lower.text);
            // The split renderer colors each half itself.
            this._color = this._provider.color;
            this._level = null;
            this._unlimited = false;
            this._percent = null;
        } else {
            this._updateLabel(this._primaryLabel, slot);
            this._updateLabel(this._secondaryLabel, null);
            this._separator.visible = false;
            this._valuesBox.visible = Boolean(slot.text);
            this._color = groupColor(this._provider, slot.limit);
            this._level = slot.exhausted ? 'exhausted' : slot.low ? 'low' : null;
            const unlimited = Boolean(slot.limit) && isUnlimited(slot.limit);
            this._unlimited = unlimited && dashUnlimited;
            this._percent = unlimited ? 100 : slot.limit?.percent;
        }

        this._dial.visible = slot.ring || slot.logo;
        this._ring.visible = slot.ring;
        if (this.icon)
            this.icon.visible = slot.logo;
        const sizes = slotSizes(ringSize, logoSize, slot.ring, Boolean(this.icon) && slot.logo, Boolean(this._split));
        // One square allocation; the naturally sized icon is centered inside it.
        this._dial.set_size(sizes.dial, sizes.dial);
        if (sizes.logo)
            this.icon.icon_size = sizes.logo;
        this._ring.queue_repaint();
    }

    // Each label carries only its own window's warning. `part` is a slot, a split half, or null.
    _updateLabel(label, part) {
        label.remove_style_class_name('ai-usage-low');
        label.remove_style_class_name('ai-usage-exhausted');
        label.text = part?.text ?? '';
        label.visible = Boolean(part?.text);
        if (part?.exhausted)
            label.add_style_class_name('ai-usage-exhausted');
        else if (part?.low)
            label.add_style_class_name('ai-usage-low');
    }

    _draw() {
        const [width, height] = this._ring.get_surface_size();
        const cr = this._ring.get_context();
        try {
            if (this._split)
                this._drawSplit(cr, width, height);
            else
                this._drawSingle(cr, width, height);
        } finally {
            cr.$dispose();
        }
    }

    // Separate butt-capped arcs, so no stroke reaches into the midline gaps.
    _drawSplit(cr, width, height) {
        const layout = splitRingLayout(Math.min(width, height));
        if (!layout)
            return;
        cr.setLineCap(0 /* BUTT */);
        for (const position of ['upper', 'lower']) {
            const part = this._split[position];
            const accent = groupColor(this._provider, part.limit);
            for (const arc of splitHalfArcs(layout, position, part, this._dashUnlimited)) {
                cr.newSubPath();
                cr.setLineWidth(arc.width);
                cr.setSourceRGBA(...(SPLIT_ROLE_RGB[arc.role] ?? accent), arc.alpha);
                cr.arc(width / 2, height / 2, layout.radius, arc.start, arc.end);
                cr.stroke();
            }
        }
    }

    _drawSingle(cr, width, height) {
        const radius = Math.max(0, Math.min(width, height) / 2 - 1.3);
        const start = -Math.PI / 2;
        cr.setLineWidth(1.6);
        if (this._unlimited) {
            // A dashed ring keeps unlimited distinct from a full quota.
            const step = Math.PI / 4;
            cr.setSourceRGBA(...this._color, 1);
            for (let index = 0; index < 8; index++) {
                cr.newSubPath();
                cr.arc(width / 2, height / 2, radius, start + index * step, start + (index + 0.55) * step);
            }
            cr.stroke();
        } else {
            if (this._level === 'exhausted')
                cr.setSourceRGBA(...EXHAUSTED_RGB, 0.9);
            else
                cr.setSourceRGBA(0.57, 0.57, 0.57, 0.65);
            cr.arc(width / 2, height / 2, radius, 0, 2 * Math.PI);
            cr.stroke();
            if (this._percent > 0) {
                cr.setSourceRGBA(...(this._level === 'low' ? LOW_RGB : this._color), 1);
                cr.arc(width / 2, height / 2, radius, start, start + 2 * Math.PI * this._percent / 100);
                cr.stroke();
            }
        }
    }
}

class Meter {
    constructor(provider, folder) {
        this._provider = provider;
        this._gicon = new Gio.FileIcon({file: folder.get_child('icons').get_child(`${provider.id}.svg`)});
        this.actor = new St.BoxLayout({style_class: 'ai-usage-meter'});
        this._slots = [];
        this._gray = new Clutter.DesaturateEffect({factor: 1});
    }

    update(slots, options) {
        while (this._slots.length < slots.length) {
            const index = this._slots.length;
            const slotView = new MeterSlot(this._provider, index === 0 ? this._gicon : null);
            if (index === 0)
                slotView.icon.add_effect(this._gray);
            this._slots.push(slotView);
            this.actor.add_child(slotView.actor);
        }
        for (const [index, view] of this._slots.entries())
            view.update(slots[index], options.dashUnlimited, options.ringSize, options.logoSize);
        // Every displayed percentage is exhausted. Unlimited and unavailable windows do not count.
        const numeric = slotLimits(slots).filter(limit => Number.isFinite(limit.percent));
        this._gray.set_enabled(options.grayscale && numeric.length > 0 &&
            numeric.every(limit => limit.percent === 0));
        if (slots.filter(isSlotVisible).length > 1)
            this.actor.add_style_class_name('ai-usage-meter-grouped');
        else
            this.actor.remove_style_class_name('ai-usage-meter-grouped');
        this.actor.show();
    }
}

export default class UsagePanel extends Extension {
    enable() {
        this._settings = this.getSettings();
        migrateRefreshInterval(this._settings);
        migrateLowQuotaMarks(this._settings);
        this._python = GLib.find_program_in_path('python3');
        // Keep provider backoff deadlines and last readings even if GNOME disables on lock.
        this._backoffs ??= new Map();
        this._cache ??= new Map();
        this._states = new Map(providers.map(provider => {
            const cached = this._cache.get(provider.id);
            return [provider.id, {
                provider,
                limits: cached?.limits ?? [],
                status: cached?.status ?? null,
                message: cached?.message ?? null,
                failed: cached?.failed ?? false,
                updated: cached?.updated ?? null,
                readAt: cached?.readAt ?? null,
                pairScope: cached?.pairScope ?? null,
                nextLogin: 0, nextUsage: 0, manualAt: null,
            }];
        }));
        // Connect before the first read so GSettings reports later changes.
        this._settings.connectObject(
            'changed::panel-position', () => this._buildPanel(),
            'changed::providers', () => this._providersChanged(),
            'changed::refresh-seconds', () => this._intervalChanged(),
            'changed::automatic-refresh', () => {
                this._syncRefresh();
                this._render();
            },
            'changed::cursor-email', () => this._credentialsChanged('cursor'),
            'changed::keyring-revision', () => this._credentialsChanged(),
            ...DISPLAY_KEYS.flatMap(key => [`changed::${key}`, () => this._render()]),
            this,
        );
        this._buildPanel();
        this._timer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 15, () => {
            // Ages, countdowns and expiry change without a new report.
            this._render();
            return GLib.SOURCE_CONTINUE;
        });
        this._sessionModeSignal = Main.sessionMode.connect('updated', () => this._syncRefresh());
        this._screenShieldSignals = ['locked-changed', 'active-changed'].map(signal =>
            Main.screenShield?.connect(signal, () => this._syncRefresh()));
        this._syncRefresh();
    }

    disable() {
        Main.sessionMode.disconnect(this._sessionModeSignal);
        for (const signal of this._screenShieldSignals) {
            if (signal)
                Main.screenShield.disconnect(signal);
        }
        this._stopRefreshTimer();
        for (const state of this._states.values())
            this._cancelJob(state);
        GLib.Source.remove(this._timer);
        this._settings.disconnectObject(this);
        this._stopMenuTimer();
        this._button.destroy();
        this._button = null;
        this._details = null;
        this._refreshButton = null;
        this._headerStatus = null;
        this._meters = null;
        this._meterBox = null;
        this._overflow = null;
        this._fallback = null;
        this._settings = null;
        this._states = null;
    }

    _buildPanel() {
        this._stopMenuTimer();
        this._button?.destroy();
        this._button = new PanelMenu.Button(0.5, 'AI Usage Panel');
        const meters = new St.BoxLayout({style_class: 'ai-usage-meters'});
        this._meterBox = meters;
        this._meters = new Map();
        for (const provider of providers) {
            const meter = new Meter(provider, this.dir);
            this._meters.set(provider.id, meter);
            meters.add_child(meter.actor);
        }
        this._overflow = new St.Label({y_align: Clutter.ActorAlign.CENTER, visible: false});
        meters.add_child(this._overflow);
        this._fallback = new St.Icon({
            icon_name: 'view-more-horizontal-symbolic',
            style_class: 'system-status-icon',
            visible: false,
        });
        meters.add_child(this._fallback);
        this._button.add_child(meters);

        this._button.menu.addMenuItem(this._buildHeader());
        this._details = new PopupMenu.PopupMenuSection();
        this._button.menu.addMenuItem(this._details);
        this._button.menu.connect('open-state-changed', (_menu, open) => {
            this._stopMenuTimer();
            if (!open)
                return;
            this._render();
            // Re-enable Refresh as soon as the cooldown ends, only while the menu is visible.
            this._menuTimer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1, () => {
                this._updateRefreshItem();
                return GLib.SOURCE_CONTINUE;
            });
        });
        Main.panel.addToStatusArea(this.uuid, this._button, 1, this._settings.get_string('panel-position'));
        this._render();
    }

    _stopMenuTimer() {
        if (this._menuTimer)
            GLib.Source.remove(this._menuTimer);
        this._menuTimer = null;
    }

    _screenInactive() {
        return Main.sessionMode.isLocked || Main.screenShield?.locked || Main.screenShield?.active;
    }

    _syncRefresh() {
        if (this._screenInactive()) {
            this._stopRefreshTimer();
            for (const state of this._states.values()) {
                this._cancelJob(state);
                state.nextLogin = state.nextUsage = 0;
            }
        } else if (!this._settings.get_boolean('automatic-refresh')) {
            this._stopRefreshTimer();
        } else if (!this._refreshTimer) {
            this._refreshTimer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1, () => {
                this._poll();
                return GLib.SOURCE_CONTINUE;
            });
            this._poll();
        }
        this._updateRefreshItem();
    }

    _stopRefreshTimer() {
        if (this._refreshTimer)
            GLib.Source.remove(this._refreshTimer);
        this._refreshTimer = null;
    }

    _cancelJob(state) {
        const job = state.job;
        if (!job)
            return;
        state.job = null;
        job.process?.send_signal(SIGTERM);
        job.cancellable.cancel();
    }

    _resetState(state) {
        this._cancelJob(state);
        this._cache?.delete(state.provider.id);
        state.limits = [];
        state.status = null;
        state.message = null;
        state.failed = false;
        state.updated = null;
        state.readAt = null;
        state.pairScope = null;
        state.nextLogin = state.nextUsage = 0;
        state.manualAt = null;
    }

    _providersChanged() {
        const enabled = new Set(this._settings.get_strv('providers'));
        for (const [id, state] of this._states) {
            if (!enabled.has(id))
                this._resetState(state);
        }
        this._poll();
        this._render();
    }

    _intervalChanged() {
        const interval = this._settings.get_int('refresh-seconds');
        for (const state of this._states.values()) {
            if (state.updated && !state.message)
                state.nextUsage = state.updated + interval;
        }
        this._poll();
        this._render();
    }

    _credentialsChanged(provider = null) {
        for (const state of this._states.values()) {
            if (state.provider.apiKey && (!provider || state.provider.id === provider))
                this._resetState(state);
        }
        this._poll();
        this._render();
    }

    _poll(manual = false) {
        if (!this._python || this._screenInactive() ||
            (!manual && !this._settings.get_boolean('automatic-refresh')))
            return;
        const now = seconds();
        const enabled = new Set(this._settings.get_strv('providers'));
        for (const [id, state] of this._states) {
            if (!enabled.has(id) || state.job)
                continue;
            const checkUsage = now >= this._refreshDeadline(state, manual);
            if (checkUsage || (!manual && now >= state.nextLogin))
                this._startJob(state, checkUsage, manual);
        }
    }

    _refreshDeadline(state, manual) {
        let deadline = state.nextUsage;
        // Computed on demand, so a changed cooldown applies to the current wait.
        if (manual) {
            deadline = state.manualAt === null
                ? 0 : state.manualAt + this._settings.get_int('manual-cooldown-seconds');
        }
        return Math.max(deadline, this._backoffs.get(state.provider.id) ?? 0);
    }

    async _startJob(state, checkUsage, manual = false) {
        if (this._screenInactive() ||
            (!manual && !this._settings.get_boolean('automatic-refresh')))
            return;
        const id = state.provider.id;
        const token = {cancellable: new Gio.Cancellable(), process: null};
        state.job = token;
        const current = () => this._states?.get(id) === state && state.job === token;
        const now = seconds();
        state.nextLogin = now + LOGIN_INTERVAL;
        if (checkUsage) {
            state.nextUsage = now + this._settings.get_int('refresh-seconds');
            if (manual)
                state.manualAt = now;
        }
        const args = [this._python, this.dir.get_child('collector.py').get_path(), id];
        if (!checkUsage)
            args.push('--auth-only');
        let flags = Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE;
        let input = null;
        try {
            if (state.provider.apiKey) {
                const key = await lookupKey(id, token.cancellable);
                if (!current())
                    return;
                // The screen or the setting may have changed during the keyring lookup.
                if (this._screenInactive() ||
                    (!manual && !this._settings.get_boolean('automatic-refresh'))) {
                    state.job = null;
                    state.nextLogin = state.nextUsage = 0;
                    this._render();
                    return;
                }
                const email = id === 'cursor' ? this._settings.get_string('cursor-email') : '';
                if (!key || (id === 'cursor' && !email)) {
                    this._applyReport(state, {status: 'signed-out'}, checkUsage);
                    state.job = null;
                    this._render();
                    return;
                }
                if (!checkUsage) {
                    state.job = null;
                    this._render();
                    return;
                }
                input = JSON.stringify({key, email});
                flags |= Gio.SubprocessFlags.STDIN_PIPE;
            }
            token.process = Gio.Subprocess.new(args, flags);
        } catch {
            if (!current())
                return;
            state.job = null;
            state.message = 'The quota reader could not start.';
            state.failed = true;
            this._render();
            return;
        }
        token.process.communicate_utf8_async(input, token.cancellable, (process, result) => {
            if (!current())
                return;
            state.job = null;
            try {
                const [, stdout] = process.communicate_utf8_finish(result);
                if (!process.get_successful())
                    throw new Error('Quota reader failed');
                this._applyReport(state, JSON.parse(stdout), checkUsage);
            } catch {
                state.message = 'Could not read the quota report.';
                state.failed = true;
            }
            this._render();
        });
    }

    _applyReport(state, report, checkedUsage) {
        const now = seconds();
        if (report.status === 'signed-out' || report.status === 'unavailable') {
            this._cache.delete(state.provider.id);
            state.status = report.status;
            state.limits = [];
            state.message = null;
            state.failed = false;
            state.updated = null;
            state.readAt = null;
            state.pairScope = null;
            state.nextUsage = Math.max(state.nextUsage, state.nextLogin);
            return;
        }
        if (report.status !== 'signed-in') {
            state.message = report.message;
            state.failed = true;
            return;
        }

        const returned = state.status !== 'signed-in';
        state.status = 'signed-in';
        if (report.limits) {
            // Compared with the previous report, so it is computed before replacing it.
            state.pairScope = nextPairScope(state.provider.id, report.limits, state.pairScope);
            state.limits = report.limits;
            state.message = report.limits.length ? null : 'No quota details are available for this account.';
            state.failed = false;
            state.updated = now;
            // Wall-clock time, so the displayed age includes time spent suspended.
            state.readAt = Date.now();
            this._cache.set(state.provider.id, {
                status: state.status,
                limits: state.limits,
                message: state.message,
                failed: state.failed,
                updated: state.updated,
                readAt: state.readAt,
                pairScope: state.pairScope,
            });
        } else if (report.message) {
            state.message = report.message;
            state.failed = true;
            if (report.retry_after > 0)
                this._backoffs.set(state.provider.id, now + report.retry_after);
            const cached = this._cache.get(state.provider.id);
            if (cached) {
                cached.message = state.message;
                cached.failed = true;
            }
        } else if (returned && !checkedUsage && now >= (this._backoffs.get(state.provider.id) ?? 0)) {
            this._startJob(state, true);
        }
    }

    _render() {
        const enabled = new Set(this._settings.get_strv('providers'));
        const options = readOptions(this._settings);
        const visible = [];
        const unchecked = [];
        const absent = [];
        // Meters, dropdown sections, and ties between equal quotas all follow this order.
        const order = orderProviders(providers.map(provider => provider.id), options.providerOrder);
        for (const [index, id] of order.entries()) {
            const actor = this._meters.get(id).actor;
            if (this._meterBox.get_child_at_index(index) !== actor)
                this._meterBox.set_child_at_index(actor, index);
        }
        for (const id of order) {
            const state = this._states.get(id);
            if (!enabled.has(id))
                continue;
            if (state.status === 'signed-in')
                visible.push(state);
            else if (state.status === 'signed-out' || state.status === 'unavailable')
                absent.push(state);
            else if (!options.automatic)
                unchecked.push(state);
        }

        // Meters with nothing to draw are left out before ranking. One wall-clock time per pass
        // keeps expiry, staleness, and ages consistent across meters.
        const now = Date.now();
        const entries = visible.map(state => this._panelEntry(state, options, now))
            .filter(entry => entry.slots(false).some(isSlotVisible));
        let shown = entries;
        if (options.overflow && entries.length > options.overflowCount) {
            const picked = pickLowest(entries, options.overflowCount);
            shown = entries.filter(entry => picked.has(entry.id));
        }
        const shownIds = new Set(shown.map(entry => entry.id));
        const hidden = entries.filter(entry => !shownIds.has(entry.id));
        for (const [id, meter] of this._meters) {
            if (!shownIds.has(id))
                meter.actor.hide();
        }
        const showName = options.showNames &&
            !(options.adaptiveNames && shown.length >= ADAPTIVE_NAMES_COUNT);
        const announcements = shown.map(entry => {
            this._meters.get(entry.id).update(entry.slots(showName), options);
            return entry.description();
        });

        this._overflow.visible = hidden.length > 0;
        this._overflow.text = `+${hidden.length}`;
        if (hidden.length) {
            const names = hidden.map(({state}) => state.provider.title ?? state.provider.name);
            announcements.push(`${hidden.length} more in the menu: ${names.join(', ')}`);
        }

        // Signed-in providers with nothing drawn, and manual refresh, both need a way into the menu.
        const manualAccess = !options.automatic && enabled.size > 0;
        const fallback = !shown.length && (visible.length > 0 || manualAccess || options.emptyIndicator);
        this._fallback.visible = fallback;
        this._button.visible = shown.length > 0 || fallback;
        let name = announcements.join(', ');
        if (fallback) {
            if (visible.length)
                name = 'AI Usage Panel, open the menu for usage';
            else if (manualAccess)
                name = 'AI Usage Panel, open the menu to refresh usage';
            else
                name = 'AI Usage Panel, no provider usage to show';
        }
        this._button.set_accessible_name(name);

        if (this._button.menu.isOpen) {
            this._details.removeAll();
            const items = visible.map(state => this._providerDetails(state, options));
            items.push(...unchecked.map(state => this._uncheckedDetails(state, options)));
            if (options.signedOut)
                items.push(...absent.map(state => this._absentDetails(state)));
            if (!items.length)
                items.push(this._textItem('AI Usage Panel', 'No provider usage to show'));
            for (const item of items)
                this._details.addMenuItem(item);
        }
        this._updateRefreshItem();
    }

    _providerIcon(id) {
        return new Gio.FileIcon({file: this.dir.get_child('icons').get_child(`${id}.svg`)});
    }

    _buildHeader() {
        const item = new PopupMenu.PopupBaseMenuItem({
            reactive: false,
            can_focus: false,
            style_class: 'ai-usage-header-item',
        });
        const undim = () => item.remove_style_pseudo_class('insensitive');
        item.connect('notify::reactive', undim);
        undim();

        const header = new St.BoxLayout({style_class: 'ai-usage-header', x_expand: true});
        const titleBox = new St.BoxLayout({
            ...VERTICAL_BOX_PROPERTIES,
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        titleBox.add_child(new St.Label({text: 'AI Usage', style_class: 'ai-usage-header-title'}));
        this._headerStatus = secondaryLabel('');
        titleBox.add_child(this._headerStatus);
        header.add_child(titleBox);

        const actions = new St.BoxLayout({
            style_class: 'ai-usage-header-actions',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._refreshButton = new St.Button({
            style_class: 'ai-usage-icon-button',
            can_focus: true,
            track_hover: true,
            accessible_name: 'Refresh usage',
            child: new St.Icon({icon_name: 'view-refresh-symbolic', icon_size: 16}),
        });
        this._refreshButton.connect('clicked', () => this._poll(true));
        const prefsButton = new St.Button({
            style_class: 'ai-usage-icon-button',
            can_focus: true,
            track_hover: true,
            accessible_name: 'Preferences',
            child: new St.Icon({icon_name: 'emblem-system-symbolic', icon_size: 16}),
        });
        prefsButton.connect('clicked', () => {
            this._button.menu.close();
            this.openPreferences();
        });
        actions.add_child(this._refreshButton);
        actions.add_child(prefsButton);
        header.add_child(actions);
        item.add_child(header);
        return item;
    }

    _panelEntry(state, options, now) {
        const {id, name, title} = state.provider;
        const policy = providerPolicy(options.quotaViews, id, options.policy);
        const selection = selectPanelLimits(id, state.limits, {
            policy,
            fallback: options.quotaFallback,
            kinds: options.panelKinds,
            rings: options.rings,
            pairScope: state.pairScope,
        }, now);
        const stale = options.staleMarker && state.failed && isStale(state.readAt, options.refreshSeconds, now);
        return {
            id,
            state,
            // Only active, selected percentages rank, so a waiting half never does.
            percent: lowestPercent(selection.limits),
            slots: showName => panelSlots(id, selection, options, {name, showName, stale}),
            description: () => meterDescription(title ?? name, id, selection, options,
                stale ? updatedAgo(state.readAt, now) : null),
        };
    }

    _updateRefreshItem() {
        const enabled = new Set(this._settings.get_strv('providers'));
        const states = [...this._states.values()].filter(state => enabled.has(state.provider.id));
        const automatic = this._settings.get_boolean('automatic-refresh');
        // In manual mode, a provider that was never checked can be refreshed too.
        const signedIn = states.filter(state => state.status === 'signed-in' ||
            (!automatic && state.status === null));
        const candidates = signedIn.length ? signedIn : states;
        const idle = candidates.filter(state => !state.job);
        const now = seconds();
        const inactive = this._screenInactive();
        const ready = !inactive && idle.some(state => now >= this._refreshDeadline(state, true));
        const checkedActive = states.filter(state => state.status === 'signed-in').length;
        let status = '';
        if (!ready && !inactive && candidates.length) {
            if (!idle.length)
                status = 'Checking quotas…';
            else if (this._settings.get_boolean('show-cooldown'))
                status = `Refresh in ${cooldownText(Math.min(...idle.map(state => this._refreshDeadline(state, true))) - now)}`;
        } else if (checkedActive) {
            status = `${checkedActive} active`;
        } else if (!automatic && candidates.length) {
            status = 'Manual refresh';
        } else if (!candidates.length) {
            status = 'No providers enabled';
        }
        this._headerStatus.text = status;
        this._headerStatus.visible = Boolean(status);
        this._refreshButton.reactive = ready;
        this._refreshButton.can_focus = ready;
        this._refreshButton.opacity = ready ? 255 : 100;
    }

    _detailsItem(title, {icon = null, age = null, gray = false} = {}) {
        const item = new PopupMenu.PopupBaseMenuItem({
            reactive: false,
            can_focus: false,
            style_class: 'ai-usage-card-item',
        });
        const undim = () => item.remove_style_pseudo_class('insensitive');
        item.connect('notify::reactive', undim);
        undim();
        const card = new St.BoxLayout({
            ...VERTICAL_BOX_PROPERTIES,
            x_expand: true,
            style_class: 'ai-usage-card',
        });
        const header = new St.BoxLayout({style_class: 'ai-usage-card-header'});
        if (icon) {
            const iconActor = new St.Icon({
                gicon: icon,
                icon_size: 16,
                y_align: Clutter.ActorAlign.CENTER,
            });
            if (gray)
                iconActor.add_effect(new Clutter.DesaturateEffect({factor: 1}));
            header.add_child(iconActor);
        }
        header.add_child(new St.Label({
            text: title,
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
            style_class: 'ai-usage-provider-title',
        }));
        if (age) {
            const ageLabel = secondaryLabel(age);
            ageLabel.y_align = Clutter.ActorAlign.CENTER;
            header.add_child(ageLabel);
        }
        card.add_child(header);
        item.add_child(card);
        return {item, column: card};
    }

    _textItem(title, text, icon = null) {
        const {item, column} = this._detailsItem(title, {icon, gray: Boolean(icon)});
        column.add_child(secondaryLabel(text));
        return item;
    }

    _absentDetails(state) {
        let text = 'Signed out';
        if (state.status === 'unavailable')
            text = 'Command-line tool not found';
        else if (state.provider.apiKey)
            text = 'Signed out — check the API key in Preferences';
        return this._textItem(state.provider.title ?? state.provider.name, text,
            this._providerIcon(state.provider.id));
    }

    _uncheckedDetails(state, options) {
        let text = NOT_CHECKED;
        if (state.job)
            text = 'Checking quota…';
        else if (state.failed)
            text = options.errors && state.message ? state.message : 'No quota data';
        return this._textItem(state.provider.title ?? state.provider.name, text,
            this._providerIcon(state.provider.id));
    }

    _providerDetails(state, options) {
        const id = state.provider.id;
        const age = options.updatedTime && state.readAt ? updatedAgo(state.readAt) : null;
        const {limits, hidden} = visibleWindows(id, state.limits, options.menuKinds);
        if (id === 'agy') {
            limits.sort((a, b) => {
                const ga = modelGroup(id, a) ?? '';
                const gb = modelGroup(id, b) ?? '';
                const gDiff = Number(!/^gemini/i.test(ga)) - Number(!/^gemini/i.test(gb)) || ga.localeCompare(gb);
                return gDiff || windowKinds.indexOf(windowKind(id, a)) - windowKinds.indexOf(windowKind(id, b));
            });
        } else if (!options.menuLabels) {
            // Without names, a fixed 5-hour, weekly, other order keeps the rows readable.
            const order = limit => windowKinds.indexOf(windowKind(id, limit));
            limits.sort((a, b) => order(a) - order(b));
        }
        const numeric = limits.filter(limit => Number.isFinite(limit.percent));
        const gray = options.grayscale && numeric.length > 0 && numeric.every(limit => limit.percent === 0);
        const {item, column} = this._detailsItem(state.provider.title ?? state.provider.name, {
            icon: this._providerIcon(id),
            age,
            gray,
        });
        for (const limit of limits)
            this._addQuota(column, state.provider, limit, options);
        if (hidden)
            column.add_child(secondaryLabel('Quota windows hidden in Preferences'));
        const backoff = (this._backoffs.get(id) ?? 0) - seconds();
        if (state.message && (!state.failed || options.errors)) {
            const note = state.failed && backoff > 0
                ? `${state.message} Retrying in ${cooldownText(backoff)}.`
                : state.message;
            column.add_child(secondaryLabel(note));
        } else if (!hidden && !state.limits.length) {
            let text = state.job || options.automatic ? 'Checking quota…' : NOT_CHECKED;
            if (backoff > 0)
                text = `Rate-limited — retrying in ${cooldownText(backoff)}`;
            else if (state.failed)
                text = 'No quota data';
            column.add_child(secondaryLabel(text));
        }
        return item;
    }

    _addQuota(column, provider, limit, options) {
        const expired = isExpired(limit);
        const low = !expired && options.menuLowIndicator && isLow(limit, options.lowThreshold);
        const exhausted = low && limit.percent === 0;
        const accent = exhausted ? EXHAUSTED_RGB : low ? LOW_RGB : groupColor(provider, limit);
        const box = new St.BoxLayout({...VERTICAL_BOX_PROPERTIES, style_class: 'ai-usage-window'});
        let value = '';
        if (expired) {
            value = options.menuValues || options.menuSpend ? '—' : '';
        } else if (isSpendOnly(limit) ? options.menuSpend : options.menuValues) {
            value = displayLimit(limit);
            if (options.leftSuffix && Number.isFinite(limit.percent))
                value += ' left';
        }

        if (options.menuLabels || value) {
            const row = new St.BoxLayout({style_class: 'ai-usage-quota-row'});
            if (options.menuLabels) {
                const titleRow = new St.BoxLayout({style_class: 'ai-usage-quota-title', x_expand: true});
                const [r, g, b] = accent.map(c => Math.round(c * 255));
                titleRow.add_child(new St.Widget({
                    style_class: 'ai-usage-dot',
                    y_align: Clutter.ActorAlign.CENTER,
                    style: `background-color: rgb(${r}, ${g}, ${b});`,
                }));
                titleRow.add_child(new St.Label({text: limit.label, x_expand: true}));
                row.add_child(titleRow);
            }
            if (value) {
                const styleClass = exhausted ? 'ai-usage-exhausted' : low ? 'ai-usage-low' : 'ai-usage-value';
                const label = new St.Label({text: value, style_class: styleClass});
                label.accessible_name = `${limit.label}, ${value}${low ? ', low' : ''}`;
                row.add_child(label);
            }
            box.add_child(row);
        }
        if (!expired && options.menuValues && Number.isFinite(limit.percent)) {
            const bar = new St.DrawingArea({style_class: 'ai-usage-bar', x_expand: true});
            bar.connect('repaint', () => {
                const [w, h] = bar.get_surface_size();
                const cr = bar.get_context();
                if (w > h && h > 0) {
                    const r = h / 2;
                    cr.setLineWidth(h);
                    cr.setLineCap(1 /* ROUND */);
                    cr.setSourceRGBA(0.5, 0.5, 0.5, 0.25);
                    cr.moveTo(r, r);
                    cr.lineTo(w - r, r);
                    cr.stroke();
                    if (limit.percent > 0) {
                        cr.setSourceRGBA(...accent, 1);
                        cr.moveTo(r, r);
                        cr.lineTo(r + (w - h) * limit.percent / 100, r);
                        cr.stroke();
                    }
                }
                cr.$dispose();
            });
            box.add_child(bar);
        }
        const reset = expired ? 'Waiting for updated quota' : resetText(limit.reset, options);
        if (reset)
            box.add_child(secondaryLabel(reset));
        if (options.menuSpend && !expired && limit.amount && limit.percent !== null)
            box.add_child(secondaryLabel(limit.amount));
        column.add_child(box);
    }
}
