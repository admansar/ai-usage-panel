// SPDX-License-Identifier: GPL-3.0-or-later
import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';
import {
    migrateLowQuotaMarks, migrateRefreshInterval, moveProvider, orderProviders, providerPolicy, providerView,
    withProviderView,
} from './format.js';
import {positions, providers} from './providers.js';
import {getSecretService, saveKey} from './secrets.js';

const VIEW_LABELS = {
    lowest: 'Lowest remaining',
    first: 'First active window',
    'five-hour': '5-hour window',
    weekly: 'Weekly window',
    both: '5-hour and weekly',
};
const providerName = provider => provider.title ?? provider.name;

function addPage(window, title, iconName) {
    const page = new Adw.PreferencesPage({title, icon_name: iconName});
    window.add(page);
    return page;
}

function addGroup(page, title, description = '') {
    const group = new Adw.PreferencesGroup({title, description});
    page.add(group);
    return group;
}

// Runs `update` now and whenever one of `keys` changes, until the window closes. Rows that share a
// key use this to stay in step.
function follow(window, settings, keys, update) {
    const handlers = [keys].flat().map(key => settings.connect(`changed::${key}`, update));
    window.connect('close-request', () => {
        for (const handler of handlers.splice(0))
            settings.disconnect(handler);
        return false;
    });
    update();
}

// `needs` names a boolean setting without which the row has no effect.
function addSwitch(settings, group, key, title, subtitle = '', needs = null) {
    const row = new Adw.SwitchRow({title, subtitle});
    let flags = Gio.SettingsBindFlags.DEFAULT;
    if (needs)
        flags |= Gio.SettingsBindFlags.NO_SENSITIVITY;
    settings.bind(key, row, 'active', flags);
    if (needs)
        settings.bind(needs, row, 'sensitive', Gio.SettingsBindFlags.GET);
    group.add(row);
    return row;
}

// `choices` maps each stored string to its label. `read` and `write` access the stored string, and
// `keys` are the settings that can change it.
function addCombo(window, settings, {title, subtitle = '', choices, keys, read, write}) {
    const values = Object.keys(choices);
    const row = new Adw.ComboRow({title, subtitle, model: Gtk.StringList.new(Object.values(choices))});
    row.connect('notify::selected', () => {
        const value = values[row.selected];
        if (value !== undefined && value !== read())
            write(value);
    });
    follow(window, settings, keys, () => {
        const index = values.indexOf(read());
        if (index >= 0 && row.selected !== index)
            row.selected = index;
    });
    return row;
}

function addChoice(window, settings, group, key, title, choices) {
    const row = addCombo(window, settings, {
        title, choices, keys: key,
        read: () => settings.get_string(key),
        write: value => settings.set_string(key, value),
    });
    group.add(row);
    return row;
}

// For integer settings. Rows for the same key stay equal.
function addSpin(window, settings, group, key, {title, subtitle, lower, upper, page}) {
    const row = new Adw.SpinRow({
        title,
        subtitle,
        adjustment: new Gtk.Adjustment({lower, upper, step_increment: 1, page_increment: page}),
        digits: 0,
        value: settings.get_int(key),
    });
    row.connect('notify::value', () => {
        const value = Math.round(row.value);
        if (value !== settings.get_int(key))
            settings.set_int(key, value);
    });
    follow(window, settings, key, () => {
        if (Math.round(row.value) !== settings.get_int(key))
            row.value = settings.get_int(key);
    });
    group.add(row);
    return row;
}

function viewWarning(settings, policy) {
    const requested = policy === 'both' ? ['five-hour', 'weekly'] : [policy];
    const names = {'five-hour': '5-hour', weekly: 'weekly'};
    const hidden = requested.filter(kind => names[kind] && !settings.get_boolean(`panel-show-${kind}`));
    if (!hidden.length)
        return '';
    const text = `${hidden.map(kind => names[kind]).join(' and ')} hidden in Top Bar › Windows`;
    return hidden.length === requested.length ? `${text}. The fallback applies.` : text;
}

// The global quota view, shown on both the Providers and Top Bar pages.
function addDefaultView(window, settings, group, note) {
    const row = addChoice(window, settings, group, 'quota-policy', 'Default quota view', VIEW_LABELS);
    follow(window, settings, ['quota-policy', 'panel-show-five-hour', 'panel-show-weekly'], () => {
        row.subtitle = [viewWarning(settings, settings.get_string('quota-policy')), note]
            .filter(Boolean).join(' ');
    });
}

const readViews = settings => settings.get_value('provider-quota-views').deepUnpack();
const readOrder = settings => orderProviders(providers.map(item => item.id), settings.get_strv('provider-order'));

// Low quota threshold rows: both pages edit one setting, which matters with either mark on.
function addThreshold(window, settings, group) {
    return addSpin(window, settings, group, 'low-quota-threshold', {
        title: 'Low quota threshold (top bar and dropdown)',
        subtitle: 'Percent remaining. One value for both. Needs at least one low quota mark switch on.',
        lower: 1, upper: 99, page: 5,
    });
}

export default class UsagePreferences extends ExtensionPreferences {
    async fillPreferencesWindow(window) {
        const settings = this.getSettings();
        migrateRefreshInterval(settings);
        migrateLowQuotaMarks(settings);
        window.search_enabled = true;

        // Both pages show the shared threshold and keep its sensitivity in step.
        const thresholds = [];
        this._addProviders(window, settings);
        this._addTopBar(window, settings, thresholds);
        this._addDropdown(window, settings, thresholds);
        follow(window, settings, ['low-quota-indicator', 'menu-low-quota-indicator'], () => {
            const marked = settings.get_boolean('low-quota-indicator') ||
                settings.get_boolean('menu-low-quota-indicator');
            for (const row of thresholds)
                row.sensitive = marked;
        });
        this._addRefresh(window, settings);
        // Last, because it waits for libsecret after every page is in place.
        await this._addCredentials(window, settings);
    }

    _addProviders(window, settings) {
        const page = addPage(window, 'Providers', 'system-users-symbolic');
        const views = addGroup(page, 'Quota view');
        addDefaultView(window, settings, views,
            'Each provider can override this below.');

        const list = addGroup(page, 'Providers',
            'Turn providers on or off. The order here, top to bottom, is the order in the top bar, left to ' +
            'right, and in the dropdown. Open a provider to choose its quota view.');
        const rows = new Map();
        const buttons = new Map();
        let displayed = providers.map(item => item.id);

        for (const provider of providers) {
            const name = providerName(provider);
            const row = new Adw.ExpanderRow({
                title: name,
                show_enable_switch: true,
                enable_expansion: settings.get_strv('providers').includes(provider.id),
            });
            const view = addCombo(window, settings, {
                title: `${name} quota view`,
                choices: {inherit: 'Default quota view', ...VIEW_LABELS},
                keys: 'provider-quota-views',
                read: () => providerView(readViews(settings), provider.id),
                write: value => settings.set_value('provider-quota-views',
                    new GLib.Variant('a{ss}', withProviderView(readViews(settings), provider.id, value))),
            });
            row.add_row(view);
            row.connect('notify::enable-expansion', () => {
                view.sensitive = row.enable_expansion;
                const enabled = settings.get_strv('providers');
                if (row.enable_expansion === enabled.includes(provider.id))
                    return;
                const next = row.enable_expansion ? [...enabled, provider.id]
                    : enabled.filter(id => id !== provider.id);
                settings.set_strv('providers', next);
            });
            follow(window, settings, 'providers', () => {
                const enabled = settings.get_strv('providers').includes(provider.id);
                if (row.enable_expansion !== enabled)
                    row.enable_expansion = enabled;
                view.sensitive = enabled;
            });
            follow(window, settings,
                ['provider-quota-views', 'quota-policy', 'panel-show-five-hour', 'panel-show-weekly'], () => {
                    const choices = readViews(settings);
                    const policy = providerPolicy(choices, provider.id, settings.get_string('quota-policy'));
                    const inherits = providerView(choices, provider.id) === 'inherit';
                    row.subtitle = inherits ? `${VIEW_LABELS[policy]} (default)` : VIEW_LABELS[policy];
                    view.subtitle = viewWarning(settings, policy);
                });

            const move = (label, icon, delta) => {
                const button = new Gtk.Button({
                    icon_name: icon,
                    valign: Gtk.Align.CENTER,
                    css_classes: ['flat'],
                    tooltip_text: `Move ${name} ${label}`,
                });
                button.update_property([Gtk.AccessibleProperty.LABEL], [`Move ${name} ${label}`]);
                button.connect('clicked', () => {
                    const next = moveProvider(providers.map(item => item.id), settings.get_strv('provider-order'),
                        provider.id, delta);
                    if (!next)
                        return;
                    settings.set_strv('provider-order', next);
                    arrange();
                    // The button follows its provider. At the end of the list, the other one takes over.
                    const pair = buttons.get(provider.id);
                    (button.sensitive ? button : pair.find(other => other.sensitive))?.grab_focus();
                });
                return button;
            };
            const up = move('up', 'go-up-symbolic', -1);
            const down = move('down', 'go-down-symbolic', 1);
            buttons.set(provider.id, [up, down]);
            const box = new Gtk.Box({spacing: 2, valign: Gtk.Align.CENTER});
            box.append(up);
            box.append(down);
            row.add_suffix(box);

            rows.set(provider.id, row);
            list.add(row);
        }

        // Rows are re-added only when the order changed, so nothing else is rebuilt.
        function arrange() {
            const order = readOrder(settings);
            if (order.join() !== displayed.join()) {
                for (const id of displayed)
                    list.remove(rows.get(id));
                for (const id of order)
                    list.add(rows.get(id));
                displayed = order;
            }
            for (const [index, id] of order.entries()) {
                const [up, down] = buttons.get(id);
                up.sensitive = index > 0;
                down.sensitive = index < order.length - 1;
            }
        }
        follow(window, settings, 'provider-order', arrange);
    }

    _addTopBar(window, settings, thresholds) {
        const page = addPage(window, 'Top Bar', 'view-continuous-symbolic');
        const add = (...args) => addSwitch(settings, ...args);

        const layout = addGroup(page, 'Layout');
        addChoice(window, settings, layout, 'panel-position', 'Top-bar position',
            Object.fromEntries(positions.map(value => [value, value[0].toUpperCase() + value.slice(1)])));
        add(layout, 'show-names', 'Show provider names in top bar');
        add(layout, 'adaptive-names', 'Hide top-bar names when crowded',
            'Applies when four or more meters are displayed');
        add(layout, 'overflow-lowest', 'Show only the lowest providers in top bar',
            'A +N count replaces the others, which stay in the dropdown');
        const keep = addSpin(window, settings, layout, 'overflow-count', {
            title: 'Providers to keep when crowded',
            subtitle: `Lowest-quota providers kept in the top bar, 1 to ${providers.length - 1}. ` +
                'Needs “Show only the lowest providers in top bar”.',
            lower: 1, upper: providers.length - 1, page: 1,
        });
        settings.bind('overflow-lowest', keep, 'sensitive', Gio.SettingsBindFlags.GET);
        add(layout, 'show-fallback-indicator', 'Keep a top-bar indicator when empty',
            'It always appears when signed-in meters have nothing to draw, or when automatic refresh is ' +
            'off and a provider is enabled');

        const windows = addGroup(page, 'Windows', 'The default quota view is on the Providers page.');
        const fallback = addChoice(window, settings, windows, 'quota-fallback', 'Top-bar quota fallback', {
            lowest: 'Lowest remaining',
            first: 'First active window',
            none: 'Show —',
        });
        fallback.subtitle = 'When a 5-hour or weekly view, default or per provider, finds neither window it asks for';
        add(windows, 'panel-show-five-hour', 'Show 5-hour window in top bar');
        add(windows, 'panel-show-weekly', 'Show weekly window in top bar');
        add(windows, 'panel-show-other', 'Show other windows in top bar',
            'Monthly windows, Copilot categories, and spending budgets');

        const meter = addGroup(page, 'Meter');
        add(meter, 'panel-show-logos', 'Show logos in top bar');
        add(meter, 'panel-show-rings', 'Show quota rings in top bar',
            'With 5-hour and weekly selected, compatible windows share one ring. The upper half shows ' +
            '5-hour quota and the lower half shows weekly quota.');
        const ringSize = addSpin(window, settings, meter, 'panel-ring-size', {
            title: 'Ring size (px)',
            subtitle: 'Logical pixels, 16 to 28. Needs quota rings.',
            lower: 16, upper: 28, page: 2,
        });
        settings.bind('panel-show-rings', ringSize, 'sensitive', Gio.SettingsBindFlags.GET);
        const logoSize = addSpin(window, settings, meter, 'panel-logo-size', {
            title: 'Logo size (px)',
            subtitle: 'Logical pixels, 8 to 28. With a ring, capped to fit inside it. Needs logos.',
            lower: 8, upper: 28, page: 2,
        });
        settings.bind('panel-show-logos', logoSize, 'sensitive', Gio.SettingsBindFlags.GET);
        add(meter, 'panel-show-values', 'Show percentages in top bar', 'Also “Unlimited”');
        add(meter, 'panel-show-spend', 'Show spending in top bar', 'Amounts when no percentage is reported');
        add(meter, 'compact-spend', 'Compact spending in top bar', 'No ring when only an amount is reported');
        add(meter, 'grayscale-exhausted', 'Gray out exhausted logos');
        add(meter, 'dash-unlimited-ring', 'Dash unlimited quota rings');

        const labels = addGroup(page, 'Labels');
        const needsTags = 'Needs “Show window tags in top bar”';
        add(labels, 'show-window-tags', 'Show window tags in top bar',
            '5h, wk, or mo when the window is identifiable');
        add(labels, 'panel-show-five-hour-tag', 'Show 5h tag in top bar', needsTags, 'show-window-tags');
        add(labels, 'panel-show-weekly-tag', 'Show wk tag in top bar', needsTags, 'show-window-tags');
        add(labels, 'panel-show-monthly-tag', 'Show mo tag in top bar', needsTags, 'show-window-tags');
        add(labels, 'panel-show-model-group', 'Show Antigravity model group in top bar', needsTags,
            'show-window-tags');

        const warnings = addGroup(page, 'Warnings');
        add(warnings, 'low-quota-indicator', 'Mark low quotas in top bar',
            'Low quotas turn orange, and red at 0%. On a shared ring, a low half uses a thicker arc and ' +
            'red end marks indicate an exhausted half. The dropdown has its own switch.');
        thresholds.push(addThreshold(window, settings, warnings));
        add(warnings, 'show-stale-marker', 'Mark stale data in top bar',
            'After a failed refresh, a ~ before values older than two refresh intervals');
    }

    _addDropdown(window, settings, thresholds) {
        const page = addPage(window, 'Dropdown', 'view-list-symbolic');
        const add = (...args) => addSwitch(settings, ...args);

        const windows = addGroup(page, 'Windows', 'Independent of the top-bar window choices.');
        add(windows, 'menu-show-five-hour', 'Show 5-hour window in dropdown');
        add(windows, 'menu-show-weekly', 'Show weekly window in dropdown');
        add(windows, 'menu-show-other', 'Show other windows in dropdown',
            'Monthly windows, Copilot categories, and spending budgets');

        const details = addGroup(page, 'Details');
        add(details, 'menu-show-window-labels', 'Show window names in dropdown');
        add(details, 'menu-show-values', 'Show percentages in dropdown', 'Also “Unlimited”');
        add(details, 'menu-show-spend', 'Show spending in dropdown');
        add(details, 'show-left-suffix', 'Label dropdown percentages “left”',
            'Needs “Show percentages in dropdown”', 'menu-show-values');
        add(details, 'show-reset-countdown', 'Show reset countdown in dropdown',
            'Only when a reset time is reported');
        add(details, 'show-reset-time', 'Show reset date and time in dropdown');
        add(details, 'show-updated-time', 'Show data age in dropdown');
        add(details, 'show-refresh-errors', 'Show refresh errors in dropdown');
        add(details, 'show-signed-out', 'List signed-out providers in dropdown',
            'Their meters stay out of the top bar');
        add(details, 'show-cooldown', 'Show refresh cooldown text in dropdown',
            'Says when Refresh usage will be available. The cooldown itself is on the Refresh page.');

        const warnings = addGroup(page, 'Warnings');
        add(warnings, 'menu-low-quota-indicator', 'Mark low quotas in dropdown',
            'Low values turn orange, and red at 0%. The top bar has its own switch.');
        thresholds.push(addThreshold(window, settings, warnings));
    }

    _addRefresh(window, settings) {
        const page = addPage(window, 'Refresh', 'view-refresh-symbolic');
        const refresh = addGroup(page, 'Refresh', 'Refresh pauses while the screen is locked or blanked.');
        addSwitch(settings, refresh, 'automatic-refresh', 'Automatic refresh',
            'When off, an empty top bar still shows ⋯ if a provider is enabled, so you can refresh');
        const interval = addSpin(window, settings, refresh, 'refresh-seconds', {
            title: 'Refresh interval (seconds)',
            subtitle: 'Time between automatic quota checks, 30 seconds or more',
            lower: 30, upper: 86400, page: 10,
        });
        settings.bind('automatic-refresh', interval, 'sensitive', Gio.SettingsBindFlags.GET);
        addSpin(window, settings, refresh, 'manual-cooldown-seconds', {
            title: 'Manual refresh cooldown (seconds)',
            subtitle: '0 turns it off. Delays requested by providers always apply. ' +
                'The cooldown text is a Dropdown setting.',
            lower: 0, upper: 86400, page: 10,
        });
    }

    async _addCredentials(window, settings) {
        const page = addPage(window, 'Credentials', 'dialog-password-symbolic');
        const apiKeys = addGroup(page, 'API Keys',
            'Keys are stored in your system keyring. Cursor requires a team admin key.');
        const member = new Adw.EntryRow({
            title: 'Cursor team member email',
            show_apply_button: true,
            text: settings.get_string('cursor-email'),
        });
        member.connect('apply', () => settings.set_string('cursor-email', member.text.trim()));
        apiKeys.add(member);

        const cancellable = new Gio.Cancellable();
        window.connect('close-request', () => {
            cancellable.cancel();
            return false;
        });
        const service = await getSecretService();
        if (!service) {
            apiKeys.description = 'Install the libsecret GObject bindings to configure API keys.';
            return;
        }
        for (const provider of providers.filter(item => item.apiKey)) {
            const row = new Adw.PasswordEntryRow({title: `${provider.name} key`, show_apply_button: true});
            const clear = new Gtk.Button({label: 'Remove', valign: Gtk.Align.CENTER});
            const status = new Adw.ActionRow({title: '', visible: false});
            async function writeKey(key) {
                row.sensitive = false;
                status.visible = true;
                status.title = key ? 'Saving key…' : 'Removing key…';
                try {
                    const saved = await saveKey(service, provider.id, `AI Usage Panel — ${provider.name}`, key, cancellable);
                    if (key && !saved)
                        throw new Error('The key was not saved');
                    settings.set_uint('keyring-revision', (settings.get_uint('keyring-revision') + 1) >>> 0);
                    status.title = key ? 'Key saved' : 'Key removed';
                    row.text = '';
                } catch {
                    status.title = 'Could not update the system keyring';
                } finally {
                    row.sensitive = true;
                }
            }
            row.connect('apply', () => {
                if (row.text.trim())
                    void writeKey(row.text.trim());
            });
            clear.connect('clicked', () => void writeKey(''));
            row.add_suffix(clear);
            apiKeys.add(row);
            apiKeys.add(status);
        }
    }
}
