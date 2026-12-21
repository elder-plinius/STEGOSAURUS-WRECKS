/* Local data inventory and controls. Render text as text, never imported markup. */
(() => {
    'use strict';
    const S = ST3GGLocalStore, session = ST3GGSession;
    let panel, dialog, trigger, warning, body, summary, inventoryStatus, refreshing = false, rerender = false;
    let carrierPreviews;
    const el = (tag, text, cls) => { const node = document.createElement(tag); if (text !== undefined) node.textContent = text; if (cls) node.className = cls; return node; };
    const bytes = value => value == null ? 'Unavailable' : formatSize(value);
    const size = record => new Blob([JSON.stringify(record.data || record)]).size;
    const time = stamp => new Date(stamp).toLocaleString();
    function action(host, label, work, destructive = false) {
        const button = el('button', label, 'btn btn-secondary btn-sm'); button.type = 'button'; if (destructive) button.classList.add('local-danger');
        button.onclick = async () => { button.disabled = true; try { await work(); } catch (error) { message(error.message, host.closest('dialog')); } finally { button.disabled = false; } }; host.append(button); return button;
    }
    function message(text, inDialog = false) {
        const note = document.getElementById(inDialog ? 'project-data-message' : 'local-data-message');
        note.textContent = text;
        if (!inDialog) note.scrollIntoView({ block: 'nearest' });
    }
    function positionDialog() {
        if (!dialog.open) return;
        const rect = trigger.getBoundingClientRect();
        const entryBottom = trigger.parentElement.getBoundingClientRect().bottom;
        const viewport = document.documentElement;
        const zoom = Number(getComputedStyle(document.body).zoom) || 1;
        const gutter = 12 * zoom, gap = 8 * zoom;
        const below = Math.max(gutter, Math.min(entryBottom + gap, viewport.clientHeight - gutter));
        const above = Math.max(gutter, Math.min(rect.top - gap, viewport.clientHeight - gutter));
        const openAbove = viewport.clientHeight - below < 240 * zoom && above > viewport.clientHeight - below;
        const right = Math.min(viewport.clientWidth - rect.right, viewport.clientWidth - dialog.getBoundingClientRect().width - gutter);
        dialog.style.right = `${Math.max(gutter, right) / zoom}px`;
        dialog.style.top = openAbove ? 'auto' : `${below / zoom}px`;
        dialog.style.bottom = openAbove ? `${(viewport.clientHeight - above) / zoom}px` : 'auto';
        dialog.style.maxHeight = `${(openAbove ? above - gutter : viewport.clientHeight - below - gutter) / zoom}px`;
    }
    function open() {
        if (dialog.open) return;
        dialog.returnValue = '';
        dialog.showModal();
        positionDialog();
        trigger.setAttribute('aria-expanded', 'true');
        void refresh();
    }
    function group(title, host = body) {
        const details = el('details'), heading = el('summary', title); details.append(heading); host.append(details); return details;
    }
    function checkbox(host, label, checked, work) {
        const wrap = el('label', undefined, 'local-option'), input = el('input'); input.type = 'checkbox'; input.checked = checked;
        input.onchange = async () => { try { await work(input.checked); } catch (error) { input.checked = !input.checked; message(error.message); } }; wrap.append(input, el('span', label)); host.append(wrap);
    }
    async function inventory() {
        const [projects, assets, library, history] = await Promise.all(['projects', 'assets', 'library', 'history'].map(name => S.list(name)));
        const sizes = new Map(assets.map(asset => [asset.id, asset.size])), uses = new Map();
        const byRecord = new Map();
        for (const [category, records] of [['projects', projects], ['library', library], ['history', history]]) for (const record of records) {
            const references = new Map();
            const addReference = ({ asset, mime }, name) => {
                if (!references.has(asset)) references.set(asset, { names: new Set(), mime });
                const reference = references.get(asset);
                if (typeof name === 'string' && name.trim()) reference.names.add(name);
                reference.mime ||= mime;
            };
            if (record.asset) addReference({ asset: record.asset, mime: record.type }, record.name);
            else S.visitAssetReferences(record.data, addReference);
            byRecord.set(record, references);
            for (const [id, reference] of references) {
                if (!uses.has(id)) uses.set(id, []);
                uses.get(id).push({ category, id: record.id, name: record.name, ...reference });
            }
        }
        return { projects, assets, library, history, sizes, uses, byRecord, total: assets.reduce((n, asset) => n + asset.size, 0) + [...projects, ...library, ...history].reduce((n, item) => n + size(item), 0) };
    }
    function limits(estimate) {
        const ratio = estimate?.quota ? estimate.usage / estimate.quota : 0;
        if (ratio >= .95) return 'Local storage is nearly full. Manage saved data to free space.';
        if (ratio >= .8) return 'Local storage is approaching its allowance. Review saved data before adding large files.';
        return '';
    }
    async function usage() {
        const [data, estimate, protectedStorage] = await Promise.all([inventory(), navigator.storage?.estimate?.().catch(() => null), navigator.storage?.persisted?.().catch(() => false)]);
        warning.textContent = limits(estimate); warning.hidden = !warning.textContent;
        summary.textContent = `${bytes(data.total)} of recorded content · ${estimate?.quota ? bytes(Math.max(0, estimate.quota - (estimate.usage || 0))) + ' estimated browser allowance remaining' : 'Browser allowance unavailable'} · ${protectedStorage ? 'Protected against automatic eviction' : 'Standard browser retention'}`;
        return data;
    }
    const savedExtensions = new Map([
        ['image/png', 'png'], ['image/jpeg', 'jpg'], ['image/gif', 'gif'], ['image/webp', 'webp'],
        ['audio/wav', 'wav'], ['audio/mpeg', 'mp3'], ['audio/ogg', 'ogg'], ['audio/flac', 'flac'],
        ['application/zip', 'zip'], ['application/pdf', 'pdf'], ['application/json', 'json'], ['text/plain', 'txt']
    ]);
    function assetDetails(host, references, data, carrierSignal) {
        const details = carrierSignal ? host : group('Images and files (' + references.size + ')', host);
        for (const [id, reference] of references) {
            const users = data.uses.get(id);
            const names = [...new Set([...reference.names, ...users.flatMap(item => [...item.names])])];
            const [name, ...aliases] = names;
            const mime = reference.mime || users.find(item => item.mime)?.mime || '';
            const size = data.sizes.get(id);
            const kind = mime.startsWith('image/') ? 'image' : mime.startsWith('audio/') ? 'audio' : 'file';
            const label = name || (size === 0 ? 'Empty file' : `Unnamed ${kind}`);
            const row = carrierSignal ? host : group(`${label} · ${bytes(size)}`, details);
            if (carrierSignal) row.append(el('p', bytes(size) + ' stored'));
            if (aliases.length) row.append(el('p', 'Also named: ' + aliases.join(', ')));
            row.append(el('p', 'Used by: ' + [...new Set(users.map(item => item.name || item.category))].join(', ')));
            const actions = el('div', undefined, 'local-actions'); row.append(actions);
            action(actions, 'Download file', async () => {
                const value = await S.get('assets', id);
                if (!value) throw new Error('This saved file is unavailable.');
                const blob = value.blob;
                let type = mime || blob.type;
                if (!type || (!name && !savedExtensions.has(type.split(';')[0]))) {
                    const header = await blob.slice(0, 16).arrayBuffer();
                    type = ST3GGWorkflow.fromBytes(header, name || 'saved-file', 'Local data', type).blob.type;
                }
                const extension = savedExtensions.get(type.split(';')[0]) || 'bin';
                ST3GGTransfers.download(ST3GGTransfers.artifact({ blob: blob.slice(0, blob.size, type), name: name || `saved-file.${extension}`, source: 'Local asset' }));
            });
            action(actions, 'Preview file', async () => {
                const asset = await S.get('assets', id);
                if (!asset) throw new Error('This saved file is unavailable.');
                const raw = new Uint8Array(await asset.blob.arrayBuffer());
                const value = ST3GGWorkflow.fromBytes(raw, name || 'saved-file', 'Local data', mime || asset.blob.type);
                row.querySelector('.local-file-preview')?.remove();
                if(value.blob.type.startsWith('image/')) {
                    const image=el('img');image.className='local-file-preview';image.alt=name || 'Saved image';
                    const reader=new FileReader();reader.onload=()=>{image.src=reader.result;row.append(image);};reader.readAsDataURL(value.blob);
                } else {let text;try{text=new TextDecoder('utf-8',{fatal:true}).decode(raw.slice(0,8192));}catch{text='Binary file · '+bytes(raw.length);}row.append(el('pre',text,'local-file-preview'));}
            });
            if (carrierSignal) {
                const archive = el('div'); row.append(archive);
                let started = false;
                row.addEventListener('toggle', async () => {
                    if (!row.open || !row.isConnected || started || carrierSignal.aborted) return;
                    started = true;
                    try {
                        const asset = await S.get('assets', id);
                        if (!asset) throw new Error('This saved carrier is unavailable.');
                        await ST3GGWorkbench.mountCarrierArchive(archive, asset.blob, carrierSignal, {
                            workspace: { name: label, source: 'Saved carrier', onOpen: () => dialog.close('workspace') }
                        });
                    } catch (error) {
                        if (!carrierSignal.aborted && row.isConnected) message(error.message, true);
                    }
                });
            }
        }
    }
    function clearCarrierPreviews() {
        carrierPreviews?.abort();
        ST3GGWorkbench.releasePreviews(body);
    }
    async function refresh() {
        if (!body) return;
        if (refreshing) { rerender = true; return; }
        refreshing = true;
        try {
            const data = await usage();
            const settings=session.settings;
            for(const input of panel.querySelectorAll('[data-setting]'))input.checked=!!settings[input.dataset.setting];
            if (!dialog.open) return;
            const expanded = new Set([...body.querySelectorAll('details[open]')].map(n => n.querySelector('summary').textContent));
            const showProjects = !body.firstElementChild || body.firstElementChild.open;
            clearCarrierPreviews();
            carrierPreviews = new AbortController();
            body.replaceChildren();
            const projects = group(`Projects (${data.projects.length})`); projects.open = showProjects;
            if (!data.projects.length) projects.append(el('p', 'Your first edit will create an automatically saved workspace.'));
            for (const record of data.projects.sort((a, b) => b.updated - a.updated)) {
                const references = data.byRecord.get(record), ids = [...references.keys()];
                const assetSize = ids.reduce((n, id) => n + (data.sizes.get(id) || 0), 0);
                const freed = ids.filter(id => data.uses.get(id)?.length === 1).reduce((n, id) => n + (data.sizes.get(id) || 0), size(record));
                const row = group(record.name + (record.id === session.active?.id ? ' · current' : '') + ' · ' + bytes(assetSize + size(record)), projects);
                row.append(el('p', `Saved ${time(record.updated)} · deleting frees approximately ${bytes(freed)}. Shared assets remain.`));
                const actions = el('div', undefined, 'local-actions'); row.append(actions);
                action(actions, 'Open project', async () => { await session.openProject(record.id); dialog.close(); });
                action(actions, 'Export project', () => session.exportProject(record.id));
                action(actions, 'Delete project', async () => { if (confirm(`Delete “${record.name}” from this browser? Approximately ${bytes(freed)} will be freed. Current open work stays in memory; its automatic saving will pause.`)) { await session.remove('projects', record.id); await refresh(); } }, true);
                assetDetails(row, references, data);
                const detail = group('Prompts, settings and drafts', row);
                action(detail, 'Show saved details', async () => {
                    const value = await S.unpack(record.data);
                    // This inspector excludes raw binary, cycles, and credentials.
                    const seen = new WeakSet();
                    const text = JSON.stringify(value, (key, item) => {
                        if (S.secret(key)) return '[hidden]';
                        if (item instanceof Blob) return `[file: ${bytes(item.size)}]`;
                        if (ArrayBuffer.isView(item) || item instanceof ArrayBuffer) return `[binary: ${bytes(item.byteLength)}]`;
                        if (item && typeof item === 'object') { if (seen.has(item)) return '[reference]'; seen.add(item); if (item instanceof HTMLElement || (typeof AudioBuffer !== 'undefined' && item instanceof AudioBuffer)) return '[media]'; }
                        return item;
                    }, 2);
                    detail.querySelector('pre')?.remove(); detail.append(el('pre', text));
                });
            }
            for (const [category, label] of [['library', 'Carrier library'], ['history', 'Generation history']]) {
                const list = group(`${label} (${data[category].length})`);
                if (!data[category].length) list.append(el('p', 'No saved ' + label.toLowerCase() + '.'));
                for (const record of data[category].sort((a, b) => b.created - a.created)) {
                    const row = group(`${record.name || label} · ${time(record.created)}`, list);
                    assetDetails(row, data.byRecord.get(record), data, category === 'library' ? carrierPreviews.signal : undefined);
                    if (category === 'history') action(row, 'Show prompt and result', async () => {
                        row.querySelector('pre')?.remove(); const saved = await S.unpack(record.data); row.append(el('pre', JSON.stringify({ ...saved, bytes: saved.bytes ? `[${bytes(saved.bytes.byteLength)}]` : undefined }, null, 2)));
                    });
                    action(row, 'Delete saved record', async () => { if (confirm('Delete this saved record? Files still used elsewhere will remain.')) { if (category === 'library') await PolyImageLibrary.remove(record.id); else await session.remove(category, record.id); await refresh(); } }, true);
                }
            }
            const preferences=group('Preferences and connection');
            preferences.append(el('p','Manage saving choices under Configuration → Local data. Connection credentials never appear in project exports.'));
            for(const [label,storage]of [['Persistent preferences',localStorage],['Session preferences',sessionStorage]]) {
                for(const key of Object.keys(storage).filter(key=>/^(st3gg_|openrouter_)/.test(key))) {
                    const row=group(label+' · '+key,preferences);row.append(el('p',S.secret(key)?'Credential stored (hidden)':storage.getItem(key)));
                    action(row,'Remove saved preference',async()=>{if(S.secret(key))ST3GGImageAgent.configure({apiKey:''});else storage.removeItem(key);await refresh();});
                }
            }
            for (const item of body.querySelectorAll('details')) if (expanded.has(item.querySelector('summary').textContent)) item.open = true;
            inventoryStatus.textContent = '';
        } catch (error) {
            summary.textContent = 'Local data could not be read: ' + error.message;
            inventoryStatus.textContent = summary.textContent;
        }
        finally { refreshing = false; if (rerender) { rerender = false; void refresh(); } }
    }
    document.addEventListener('DOMContentLoaded', () => {
        const container = document.getElementById('configuration-panel');
        panel = el('details', undefined, 'card'); panel.id = 'local-data-panel'; panel.append(el('summary', 'Local data'));
        panel.append(el('p', 'Projects and working data stay in this browser on this device. Clearing site data removes these saves.'));
        const note = el('p'); note.id = 'local-data-message'; note.setAttribute('role', 'status'); panel.append(note);
        summary = el('p', 'Loading storage information…'); summary.id = 'local-data-usage'; panel.append(summary);
        const controls = el('div', undefined, 'local-controls'); panel.append(controls);
        const options = [
            ['enabled', 'Automatically save and restore work'], ['inputs', 'Keep inputs, prompts, attachments and editing drafts'],
            ['outputs', 'Keep reusable results'], ['history', 'Keep generation history'], ['rememberPasswords', 'Remember payload passwords on this device']
        ];
        for (const [key, label] of options) { checkbox(controls, label, session.settings[key], value => session.configure({ [key]: value }));controls.lastElementChild.querySelector('input').dataset.setting=key; }
        checkbox(controls, 'Temporary session — pause autosave until reload', false, value => session.temporary(value));
        const actions = el('div', undefined, 'local-actions'); panel.append(actions);
        action(actions, 'Save as new project', async () => { const name = prompt('Project name', session.active?.name || 'My project'); if (name !== null) await session.saveAs(name); });
        const input = el('input'); input.type = 'file'; input.accept = '.zip,.st3gg'; input.hidden = true; input.id = 'local-project-import';
        input.onchange = async () => { const file = input.files[0]; input.value = ''; if (!file) return; try { await session.importProject(file); message('Project imported as a separate copy.'); } catch (error) { message(error.message); } }; panel.append(input);
        action(actions, 'Import project', () => input.click());
        action(actions, 'Protect saved data', async () => { const granted = await navigator.storage?.persist?.(); message(granted ? 'Browser protection enabled. You can still delete data yourself.' : 'The browser did not grant persistent storage. Automatic local saving remains available.'); await refresh(); });
        action(actions, 'Clear all saved application data', async () => { if (confirm('Delete all saved projects, files, history, preferences and connection credentials for ST3GG in this browser? Automatic saving will turn off. Open work stays in memory.')) { await session.clearAll(); await refresh(); } }, true);
        panel.append(el('p', 'Saving choices affect future saves. To remove existing records, open Project Data. Browser allowance is an estimate, not guaranteed free disk space.'));
        container.prepend(panel); panel.addEventListener('toggle', () => { if (panel.open) void refresh(); });

        const toolbar = document.getElementById('workflow-bar') || container;
        trigger = el('button', 'Project Data', 'btn btn-secondary btn-sm');
        trigger.type = 'button'; trigger.id = 'local-save-status';
        trigger.setAttribute('aria-haspopup', 'dialog');
        trigger.setAttribute('aria-controls', 'local-data-dialog');
        trigger.setAttribute('aria-expanded', 'false');
        trigger.addEventListener('click', open);
        const saveStatus = el('p', session.status, 'local-save-state');
        saveStatus.setAttribute('role', 'status');
        const entry = el('div', undefined, 'project-data-entry'); entry.append(trigger, saveStatus); toolbar.append(entry);
        warning = el('p', undefined, 'local-storage-warning'); warning.id = 'local-storage-warning'; warning.hidden = true; warning.setAttribute('role', 'status'); toolbar.append(warning);
        document.addEventListener('st3gg-save-status', event => { saveStatus.textContent = event.detail; });

        dialog = el('dialog'); dialog.id = 'local-data-dialog';
        dialog.setAttribute('aria-labelledby', 'project-data-title');
        const header = el('div', undefined, 'project-data-header');
        const title = el('h2', 'Project Data'); title.id = 'project-data-title';
        const close = el('button', 'Close', 'btn btn-secondary btn-sm');
        close.type = 'button'; close.autofocus = true;
        close.addEventListener('click', () => dialog.close());
        header.append(title, close);
        const feedback = el('div', undefined, 'project-data-feedback');
        const actionStatus = el('p'); actionStatus.id = 'project-data-message'; actionStatus.setAttribute('role', 'status');
        inventoryStatus = el('p'); inventoryStatus.setAttribute('role', 'status');
        feedback.append(actionStatus, inventoryStatus);
        body = el('div'); body.id = 'local-data-inventory';
        dialog.append(header, feedback, body); document.body.append(dialog);
        dialog.addEventListener('close', () => {
            if (dialog.open) return;
            clearCarrierPreviews();
            trigger.setAttribute('aria-expanded', 'false');
            if (dialog.returnValue !== 'workspace') trigger.focus({ preventScroll: true });
        });
        const onBackdrop = event => {
            const rect = dialog.getBoundingClientRect();
            return event.target === dialog && (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom);
        };
        let backdropPress = false;
        dialog.addEventListener('pointerdown', event => { backdropPress = onBackdrop(event); });
        dialog.addEventListener('click', event => { if (backdropPress && onBackdrop(event)) dialog.close(); });
        window.addEventListener('resize', positionDialog);

        document.addEventListener('st3gg-library-save-error', event => { warning.hidden = false; warning.textContent = event.detail; });
        document.addEventListener('st3gg-local-data-change', () => { void refresh(); });
        document.addEventListener('st3gg-session-ready', () => {
            options.forEach(([key], i) => { controls.querySelectorAll('input[type=checkbox]')[i].checked = session.settings[key]; }); void refresh();
        });
    });
    window.ST3GGLocalData = { open, refresh, inventory, limits };
})();
