// SPDX-License-Identifier: GPL-3.0-or-later
import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';
import {positions, providers} from './providers.js';
import {getSecretService, saveKey} from './secrets.js';

export default class UsagePreferences extends ExtensionPreferences {
    async fillPreferencesWindow(window) {
        const settings = this.getSettings();
        const page = new Adw.PreferencesPage();
        window.add(page);

        const accounts = new Adw.PreferencesGroup({
            title: 'Providers',
            description: 'Choose which signed-in providers appear in the top bar.',
        });
        for (const provider of providers) {
            const row = new Adw.SwitchRow({
                title: provider.title ?? provider.name,
                active: settings.get_strv('providers').includes(provider.id),
            });
            row.connect('notify::active', () => {
                const selected = new Set(settings.get_strv('providers'));
                if (row.active)
                    selected.add(provider.id);
                else
                    selected.delete(provider.id);
                settings.set_strv('providers', providers.map(item => item.id).filter(id => selected.has(id)));
            });
            accounts.add(row);
        }
        page.add(accounts);

        const panel = new Adw.PreferencesGroup({title: 'Top Bar'});
        const position = new Adw.ComboRow({
            title: 'Position',
            model: Gtk.StringList.new(['Left', 'Center', 'Right']),
            selected: positions.indexOf(settings.get_string('panel-position')),
        });
        position.connect('notify::selected', () => settings.set_string('panel-position', positions[position.selected]));
        panel.add(position);

        const names = new Adw.SwitchRow({title: 'Show provider names'});
        settings.bind('show-names', names, 'active', Gio.SettingsBindFlags.DEFAULT);
        panel.add(names);

        const interval = new Adw.SpinRow({
            title: 'Refresh interval',
            subtitle: 'Minutes between quota checks',
            adjustment: new Gtk.Adjustment({lower: 3, upper: 60, step_increment: 1, page_increment: 5}),
            digits: 0,
            value: settings.get_int('refresh-minutes'),
        });
        interval.connect('notify::value', () => settings.set_int('refresh-minutes', interval.value));
        panel.add(interval);
        page.add(panel);

        const apiKeys = new Adw.PreferencesGroup({
            title: 'API Keys',
            description: 'Keys are stored in your system keyring. Cursor requires a team admin key.',
        });
        page.add(apiKeys);
        const member = new Adw.EntryRow({
            title: 'Cursor team member email',
            show_apply_button: true,
            text: settings.get_string('cursor-email'),
        });
        member.connect('apply', () => settings.set_string('cursor-email', member.text.trim()));
        apiKeys.add(member);

        const service = await getSecretService();
        if (!service) {
            apiKeys.description = 'Install the libsecret GObject bindings to configure API keys.';
            return;
        }
        const cancellable = new Gio.Cancellable();
        window.connect('close-request', () => {
            cancellable.cancel();
            return false;
        });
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
