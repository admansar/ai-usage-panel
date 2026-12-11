// SPDX-License-Identifier: GPL-3.0-or-later
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {providers} from './providers.js';
import {lookupKey} from './secrets.js';

const LOGIN_INTERVAL = 60;
const MANUAL_INTERVAL = 45;
const seconds = () => GLib.get_monotonic_time() / 1_000_000;

function displayPercent(percent) {
    if (percent === null)
        return 'Unlimited';
    if (percent > 0 && percent < 1)
        return '<1%';
    if (percent > 99 && percent < 100)
        return `${percent.toFixed(1)}%`;
    return `${Math.round(percent)}%`;
}

function displayLimit(limit) {
    return limit.percent === null && limit.amount ? limit.amount : displayPercent(limit.percent);
}

function resetDate(value) {
    if (!value)
        return null;
    return new Date(value.length === 10 ? `${value}T00:00:00` : value);
}

function isExpired(limit) {
    const reset = resetDate(limit.reset);
    if (!reset)
        return false;
    if (limit.reset.length === 10)
        reset.setDate(reset.getDate() + 1);
    return reset.getTime() <= Date.now();
}

function formatReset(value) {
    const date = resetDate(value);
    if (!date || !Number.isFinite(date.getTime()))
        return null;
    const dateStyle = {month: 'short', day: 'numeric'};
    const timeStyle = value.length === 10 ? {} : {hour: 'numeric', minute: '2-digit'};
    return new Intl.DateTimeFormat(undefined, {...dateStyle, ...timeStyle}).format(date);
}

class Meter {
    constructor(provider, folder) {
        this.actor = new St.BoxLayout({style_class: 'ai-usage-meter'});
        this._label = new St.Label({y_align: Clutter.ActorAlign.CENTER});
        this._dial = new St.Widget({
            style_class: 'ai-usage-dial',
            layout_manager: new Clutter.BinLayout(),
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._ring = new St.DrawingArea({x_expand: true, y_expand: true});
        this._icon = new St.Icon({
            gicon: new Gio.FileIcon({file: folder.get_child('icons').get_child(`${provider.id}.svg`)}),
            icon_size: 13,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._gray = new Clutter.DesaturateEffect({factor: 1});
        this._icon.add_effect(this._gray);
        this._ring.connect('repaint', () => this._draw(provider.color));
        this._dial.add_child(this._ring);
        this._dial.add_child(this._icon);
        this.actor.add_child(this._dial);
        this.actor.add_child(this._label);
    }

    update(state, showNames) {
        const limit = state.limits.find(item => !isExpired(item));
        const value = limit ? displayLimit(limit) : '—';
        this._percent = limit && !limit.amount ? (limit.percent ?? 100) : limit?.percent;
        this._gray.set_enabled(this._percent === 0);
        this._label.text = showNames ? `${state.provider.name} ${value}` : value;
        this.actor.visible = state.status === 'signed-in';
        this._ring.queue_repaint();
        if (!limit)
            return `${state.provider.name} quota unavailable`;
        const explanation = limit.percent === null ? value : `${value} remaining`;
        return `${state.provider.name} ${explanation}`;
    }

    _draw(color) {
        const [width, height] = this._ring.get_surface_size();
        const cr = this._ring.get_context();
        const radius = Math.max(0, Math.min(width, height) / 2 - 1.3);
        const start = -Math.PI / 2;
        cr.setLineWidth(1.6);
        cr.setSourceRGBA(0.57, 0.57, 0.57, 0.65);
        cr.arc(width / 2, height / 2, radius, 0, 2 * Math.PI);
        cr.stroke();
        if (this._percent > 0) {
            cr.setSourceRGBA(...color, 1);
            cr.arc(width / 2, height / 2, radius, start, start + 2 * Math.PI * this._percent / 100);
            cr.stroke();
        }
        cr.$dispose();
    }
}

export default class UsagePanel extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._python = GLib.find_program_in_path('python3');
        this._cancellable = new Gio.Cancellable();
        this._states = new Map(providers.map(provider => [provider.id, {
            provider, limits: [], status: null, message: null,
            nextLogin: 0, nextUsage: 0, nextManual: 0,
        }]));
        this._buildPanel();
        this._settings.connectObject(
            'changed::panel-position', () => this._buildPanel(),
            'changed::show-names', () => this._render(),
            'changed::providers', () => this._providersChanged(),
            'changed::refresh-minutes', () => this._intervalChanged(),
            'changed::cursor-email', () => this._credentialsChanged('cursor'),
            'changed::keyring-revision', () => this._credentialsChanged(),
            this,
        );
        this._timer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 15, () => {
            this._poll();
            return GLib.SOURCE_CONTINUE;
        });
        this._poll();
    }

    disable() {
        this._cancellable.cancel();
        this._cancellable = null;
        GLib.Source.remove(this._timer);
        this._settings.disconnectObject(this);
        this._button.destroy();
        this._button = null;
        this._details = null;
        this._refreshItem = null;
        this._meters = null;
        this._settings = null;
        this._states = null;
    }

    _buildPanel() {
        this._button?.destroy();
        this._button = new PanelMenu.Button(0.5, 'AI Usage Panel');
        const meters = new St.BoxLayout({style_class: 'ai-usage-meters'});
        this._meters = new Map();
        for (const provider of providers) {
            const meter = new Meter(provider, this.dir);
            this._meters.set(provider.id, meter);
            meters.add_child(meter.actor);
        }
        this._button.add_child(meters);

        this._details = new PopupMenu.PopupMenuSection();
        this._button.menu.addMenuItem(this._details);
        this._button.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this._refreshItem = this._button.menu.addAction('Refresh usage', () => this._poll(true));
        this._button.menu.addAction('Preferences', () => this.openPreferences());
        Main.panel.addToStatusArea(this.uuid, this._button, 1, this._settings.get_string('panel-position'));
        this._render();
    }

    _providersChanged() {
        const enabled = new Set(this._settings.get_strv('providers'));
        for (const [id, state] of this._states) {
            if (!enabled.has(id)) {
                state.limits = [];
                state.status = null;
                state.message = null;
                state.nextLogin = 0;
                state.nextUsage = 0;
                state.nextManual = 0;
                state.job = null;
            }
        }
        this._poll();
        this._render();
    }

    _intervalChanged() {
        const interval = this._settings.get_int('refresh-minutes') * 60;
        for (const state of this._states.values()) {
            if (state.updated && !state.message)
                state.nextUsage = state.updated + interval;
        }
        this._poll();
    }

    _credentialsChanged(provider = null) {
        for (const state of this._states.values()) {
            if (state.provider.apiKey && (!provider || state.provider.id === provider)) {
                state.status = null;
                state.limits = [];
                state.message = null;
                state.job = null;
                state.nextLogin = state.nextUsage = state.nextManual = 0;
            }
        }
        this._poll();
        this._render();
    }

    _poll(manual = false) {
        if (!this._python)
            return;
        const now = seconds();
        const enabled = new Set(this._settings.get_strv('providers'));
        for (const [id, state] of this._states) {
            if (!enabled.has(id) || state.job)
                continue;
            const checkUsage = manual ? now >= state.nextManual : now >= state.nextUsage;
            if (checkUsage || (!manual && now >= state.nextLogin))
                this._startJob(state, checkUsage);
        }
    }

    async _startJob(state, checkUsage) {
        const id = state.provider.id;
        const token = {};
        state.job = token;
        const current = () => this._states?.get(id) === state && state.job === token;
        const now = seconds();
        state.nextLogin = now + LOGIN_INTERVAL;
        if (checkUsage) {
            state.nextUsage = now + this._settings.get_int('refresh-minutes') * 60;
            state.nextManual = now + MANUAL_INTERVAL;
        }
        const args = [this._python, this.dir.get_child('collector.py').get_path(), id];
        if (!checkUsage)
            args.push('--auth-only');
        let flags = Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE;
        let input = null;
        let job;
        try {
            if (state.provider.apiKey) {
                const key = await lookupKey(id, this._cancellable);
                if (!current())
                    return;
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
            job = Gio.Subprocess.new(args, flags);
        } catch {
            if (!current())
                return;
            state.job = null;
            state.message = 'The quota reader could not start.';
            this._render();
            return;
        }
        job.communicate_utf8_async(input, this._cancellable, (process, result) => {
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
            }
            this._render();
        });
    }

    _applyReport(state, report, checkedUsage) {
        const now = seconds();
        if (report.status === 'signed-out' || report.status === 'unavailable') {
            state.status = report.status;
            state.limits = [];
            state.message = null;
            state.updated = null;
            return;
        }
        if (report.status !== 'signed-in') {
            state.message = report.message;
            return;
        }

        const returned = state.status !== 'signed-in';
        state.status = 'signed-in';
        if (report.limits) {
            state.limits = report.limits;
            state.message = report.limits.length ? null : 'No quota details are available for this account.';
            state.updated = now;
        } else if (report.message) {
            state.message = report.message;
            if (report.retry_after > 0) {
                state.nextManual = Math.max(state.nextManual, now + report.retry_after);
                state.nextUsage = Math.max(state.nextUsage, now + report.retry_after);
            }
        } else if (returned && !checkedUsage) {
            this._startJob(state, true);
        }
    }

    _render() {
        const enabled = new Set(this._settings.get_strv('providers'));
        const showNames = this._settings.get_boolean('show-names');
        const announcements = [];
        const visible = [];
        for (const [id, state] of this._states) {
            const meter = this._meters.get(id);
            if (!enabled.has(id) || state.status !== 'signed-in') {
                meter.actor.hide();
                continue;
            }
            announcements.push(meter.update(state, showNames));
            visible.push(state);
        }
        this._button.visible = visible.length > 0;
        this._button.set_accessible_name(announcements.join(', '));
        this._details.removeAll();
        for (const [index, state] of visible.entries()) {
            if (index > 0)
                this._details.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
            this._details.addMenuItem(this._providerDetails(state));
        }
        this._refreshItem.setSensitive(visible.some(state => !state.job && seconds() >= state.nextManual));
    }

    _providerDetails(state) {
        const item = new PopupMenu.PopupBaseMenuItem({reactive: false, can_focus: false});
        const column = new St.BoxLayout({vertical: true, x_expand: true, style_class: 'ai-usage-details'});
        const title = state.provider.title ?? state.provider.name;
        column.add_child(new St.Label({text: title, style_class: 'ai-usage-provider-title'}));
        for (const limit of state.limits) {
            const row = new St.BoxLayout({style_class: 'ai-usage-quota-row'});
            const expired = isExpired(limit);
            row.add_child(new St.Label({text: limit.label, x_expand: true}));
            row.add_child(new St.Label({text: expired ? '—' : displayLimit(limit)}));
            column.add_child(row);
            const reset = formatReset(limit.reset);
            if (expired || reset) {
                column.add_child(new St.Label({
                    text: expired ? 'Waiting for updated quota' : `Resets ${reset}`,
                    style_class: 'ai-usage-secondary',
                }));
            }
            if (!expired && limit.amount && limit.percent !== null)
                column.add_child(new St.Label({text: limit.amount, style_class: 'ai-usage-secondary'}));
        }
        if (state.message) {
            column.add_child(new St.Label({text: state.message, style_class: 'ai-usage-secondary'}));
        } else if (!state.limits.length) {
            column.add_child(new St.Label({text: 'Checking quota…', style_class: 'ai-usage-secondary'}));
        }
        item.add_child(column);
        return item;
    }
}
