// SPDX-License-Identifier: GPL-3.0-or-later

let secretService;

export async function getSecretService() {
    secretService ??= import('gi://Secret?version=1').then(({default: Secret}) => ({
        Secret,
        schema: new Secret.Schema('org.gnome.shell.extensions.ai-usage-panel', Secret.SchemaFlags.NONE, {
            provider: Secret.SchemaAttributeType.STRING,
        }),
    })).catch(() => null);
    return secretService;
}

export async function lookupKey(provider, cancellable) {
    const service = await getSecretService();
    if (!service)
        return null;
    const {Secret, schema} = service;
    return new Promise((resolve, reject) => {
        Secret.password_lookup(schema, {provider}, cancellable, (_source, result) => {
            try {
                resolve(Secret.password_lookup_finish(result));
            } catch (error) {
                reject(error);
            }
        });
    });
}

export async function saveKey(service, provider, label, key, cancellable) {
    const {Secret, schema} = service;
    return new Promise((resolve, reject) => {
        if (key) {
            Secret.password_store(schema, {provider}, Secret.COLLECTION_DEFAULT, label, key,
                cancellable, (_source, result) => {
                    try {
                        resolve(Secret.password_store_finish(result));
                    } catch (error) {
                        reject(error);
                    }
                });
        } else {
            Secret.password_clear(schema, {provider}, cancellable, (_source, result) => {
                try {
                    resolve(Secret.password_clear_finish(result));
                } catch (error) {
                    reject(error);
                }
            });
        }
    });
}
