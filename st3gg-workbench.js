/* Shared input picker, session work list, and saved carrier controls. */
(() => {
    'use strict';
    const T = ST3GGTransfers, $ = id => document.getElementById(id);
    let dialog, target, lastFocus, refreshSavedCarriers, previewController, previewId = 0;
    const descriptions = {
        encode: ['Encode', 'Choose a carrier and a payload. Reuse images, audio or text from Your work.'],
        decode: ['Decode', 'Extract a payload, then send the recovered text or file to another tool.'],
        analyze: ['Analyze', 'Inspect media and file structure. Continue with Decode or Agent using the same file.'],
        polyglot: ['Image + ZIP layers', 'Compose branching image-and-archive layers. Files and image payloads are independent.'],
        matryoshka: ['Nested image payloads', 'Wrap a secret inside successive steganographic image layers.'],
        godmode: ['SPECTER', 'Encode and decode with a channel cipher.'],
        textlab: ['Text Lab', 'Hide messages inside text and pass the output to other payload editors.'],
        aiagent: ['Agent', 'Reveal or conceal using your selected models.'],
        configuration: ['Configuration'],
        knowledgebase: ['Knowledgebase']
    };
    function el(tag, text, className) { const e = document.createElement(tag); if (text) e.textContent = text; if (className) e.className = className; return e; }
    function button(label, run, host) { const b = el('button', label, 'btn btn-secondary'); b.type = 'button'; b.onclick = run; host.append(b); return b; }
    function releasePreviews(host) {
        for (const media of host.querySelectorAll('img[src^="blob:"], audio[src^="blob:"]')) {
            if (media instanceof HTMLAudioElement) media.pause();
            URL.revokeObjectURL(media.src);
            media.removeAttribute('src');
        }
    }
    function clearWork() {
        const body = $('work-picker-body');
        previewController?.abort();
        refreshSavedCarriers = null;
        releasePreviews(body);
        body.replaceChildren();
        return body;
    }
    function close() { clearWork(); dialog.close(); lastFocus?.focus({ preventScroll: true }); }
    function mediaPreview(host, value, thumbnail = false) {
        const { blob, name } = value;
        const image = blob.type.startsWith('image/');
        if (!image && (thumbnail || !blob.type.startsWith('audio/'))) return false;
        const media = el(image ? 'img' : 'audio');
        if (image) { media.alt = thumbnail ? '' : name; media.loading = 'lazy'; media.decoding = 'async'; }
        else { media.controls = true; media.preload = 'none'; media.setAttribute('aria-label', name); }
        media.src = URL.createObjectURL(blob);
        if (image) media.addEventListener('error', () => {
            if (!media.hasAttribute('src')) return;
            URL.revokeObjectURL(media.src);
            media.replaceWith(el('span', thumbnail ? 'IMG' : 'Image preview unavailable.', thumbnail ? 'work-file-mark' : 'work-error'));
        }, { once: true });
        host.append(media);
        return true;
    }
    const zipLimits = () => window.ST3GGProcessingLimits?.get().zip || PolyCore.importLimits;
    const isArchive = value => value.imageArchive || value.blob.type === 'application/zip' || /\.zip$/i.test(value.name);
    async function previewContents(host, value, signal) {
        const display = el('div', null, 'work-preview-media');
        if (mediaPreview(display, value)) host.append(display);
        else if (value.kind === 'text' || value.blob.type.startsWith('text/') || /\.(txt|md|json|csv|log|html|xml|js|css)$/i.test(value.name)) {
            const limit = 64 * 1024;
            const text = value.text?.slice(0, limit) ?? await value.blob.slice(0, limit).text();
            PolyCore.check(signal);
            const pre = el('pre', text || 'Empty text file.');
            pre.tabIndex = 0;
            host.append(pre);
            if (value.blob.size > limit) host.append(el('p', 'Text preview is limited to the first 64 KB. Download the file to read the rest.'));
        } else if (!isArchive(value)) host.append(el('p', 'Preview unavailable for this file type.'));
        if (!isArchive(value)) return;
        const directory = await readArchive(value.blob, signal);
        const contents = archiveEntries(directory, signal);
        contents.prepend(el('h3', `Archive contents · ${directory.entries.length}`));
        host.append(contents);
    }
    async function readArchive(blob, signal) {
        const limits = zipLimits();
        if (blob.size > limits.fileBytes) throw new Error('This archive exceeds the file size limit in Configuration.');
        const bytes = new Uint8Array(await blob.arrayBuffer());
        PolyCore.check(signal);
        const directory = await PolyCore.readZip(bytes, signal, undefined, { directoryOnly: true });
        return { ...directory, limits };
    }
    function archiveEntries({ entries, commentBytes, limits }, signal) {
        const contents = el('div', null, 'work-archive');
        if (!entries.length) contents.append(el('p', 'This archive is empty.'));
        if (commentBytes.length) contents.append(el('p', 'ZIP comment · ' + new TextDecoder().decode(commentBytes)));
        for (const entry of entries) {
            const { name, raw } = entry;
            if (entry.kind === 'folder') { contents.append(el('p', name, 'work-archive-folder')); continue; }
            const item = el('details');
            const summary = el('summary');
            summary.append(el('span', name), el('small', formatSize(raw.size)));
            const result = el('div', null, 'work-archive-preview');
            item.append(summary, result); contents.append(item);
            item.addEventListener('toggle', async () => {
                if (!item.open || result.hasChildNodes() || !item.isConnected) return;
                await loadPreview(result, signal, async preview => {
                    if (entry.commentBytes.length) preview.append(el('p', 'ZIP comment · ' + new TextDecoder().decode(entry.commentBytes)));
                    let expanded = 0;
                    const check = size => {
                        if (expanded + size > limits.expandedBytes) throw new Error('This file exceeds the expanded ZIP limit in Configuration.');
                    };
                    const data = await PolyCore.unpack(raw, signal, { check, consume(size) { check(size); expanded += size; } });
                    PolyCore.check(signal);
                    const file = ST3GGWorkflow.fromBytes(data, name, 'Archive file');
                    try { await previewContents(preview, file, signal); }
                    finally { if (!signal.aborted) button('Download file', () => T.download(file), preview); }
                });
            });
        }
        PolyCore.check(signal);
        return contents;
    }
    async function mountCarrierArchive(host, blob, signal, { containerEnd, workspace } = {}) {
        // The image signature and ZIP end record are enough to detect the appended archive.
        const sample = new Blob([blob.slice(0, 4), blob.slice(Math.max(4, blob.size - 65557))]);
        const bytes = new Uint8Array(await sample.arrayBuffer());
        if (signal.aborted || !host.isConnected || !PolyCore.hasImageArchive(bytes)) return;
        const fromScan = containerEnd !== undefined;
        const workspaceSource = workspace || (fromScan && { name: blob.name, source: 'Analyze' });
        const details = el('details');
        const heading = el('summary', fromScan ? 'Checking appended ZIP' : 'Archive contents');
        details.open = true;
        details.append(heading); host.append(details);
        await loadPreview(details, signal, async preview => {
            try {
                const directory = await readArchive(blob, signal);
                if (fromScan && directory.startOffset < containerEnd) throw new Error('The ZIP directory points inside the image container.');
                const count = directory.entries.length;
                heading.textContent = fromScan ? `Image + ZIP detected · ${count} ${count === 1 ? 'entry' : 'entries'}` : `Archive contents · ${count}`;
                if (workspaceSource) {
                    const actions = el('div', null, 'result-actions');
                    const status = el('p', null, 'work-status');
                    status.setAttribute('role', 'status');
                    const { name, source, onOpen } = workspaceSource;
                    openWorkspaceButton(actions, () => T.artifact({ blob, name, source, imageArchive: true }), status, onOpen);
                    preview.append(actions, status);
                }
                preview.append(archiveEntries(directory, signal));
            } catch (error) {
                if (!signal.aborted && fromScan) heading.textContent = 'Appended ZIP could not be verified';
                throw error;
            }
        });
    }
    async function loadPreview(host, signal, draw) {
        const status = el('p', 'Loading preview…');
        status.setAttribute('role', 'status');
        const preview = el('div', null, 'work-preview-content');
        host.append(status, preview);
        try {
            await draw(preview);
            PolyCore.check(signal);
            if (host.isConnected) status.remove();
        } catch (error) {
            if (!signal.aborted && host.isConnected) {
                status.textContent = error.message || 'Could not open this preview.';
                status.classList.add('work-error');
            }
        } finally {
            if (signal.aborted || !host.isConnected) releasePreviews(preview);
        }
    }
    function workItem(value, signal) {
        const row = el('article', null, 'work-item');
        const header = el('div', null, 'work-item-header');
        const controls = el('div', null, 'result-actions');
        const panel = el('div', null, 'work-preview-panel');
        const previewLabel = el('span', 'Preview', 'work-preview-action');
        panel.hidden = true;
        panel.id = `work-preview-${++previewId}`;
        const trigger = button(null, () => {
            panel.hidden = !panel.hidden;
            trigger.setAttribute('aria-expanded', String(!panel.hidden));
            previewLabel.textContent = panel.hidden ? 'Preview' : 'Hide preview';
            if (panel.hidden) for (const audio of panel.querySelectorAll('audio')) audio.pause();
            else if (!panel.hasChildNodes()) void loadPreview(panel, signal, preview => previewContents(preview, value, signal));
        }, header);
        trigger.className = 'work-preview-trigger';
        trigger.setAttribute('aria-controls', panel.id);
        trigger.setAttribute('aria-expanded', 'false');
        const thumbnail = el('span', null, 'work-thumbnail');
        if (!mediaPreview(thumbnail, value, true)) thumbnail.append(el('span', value.kind === 'text' ? 'TXT' : value.blob.type.startsWith('audio/') ? 'AUD' : 'FILE', 'work-file-mark'));
        thumbnail.setAttribute('aria-hidden', 'true');
        const type = value.imageArchive ? 'Image + ZIP' : value.kind === 'text' ? 'Text' : value.blob.type || 'File';
        const label = el('span', null, 'work-item-label');
        label.append(el('strong', value.name), el('small', `${value.source} · ${type} · ${formatSize(value.blob.size)}`), previewLabel);
        trigger.append(thumbnail, label);
        header.append(controls); row.append(header, panel);
        return { row, controls };
    }
    async function send(value, id = target, trigger, onOpen) {
        const port = T.input(id);
        if (!port) return;
        const fromOutside = !dialog.open;
        const finish = () => {
            if (dialog.open) close();
            onOpen?.();
            port.reveal?.(value);
        };
        let result;
        try {
            result = await T.transfer(value, id);
            if (result.needsReplacement) {
                const body = clearWork();
                if (!dialog.open) {
                    lastFocus = trigger || document.activeElement;
                    $('work-picker-title').textContent = 'Replace workspace?';
                    dialog.showModal();
                }
                const question = id === 'polyglot.open' ? 'Replace the current Image + ZIP workspace with this file?'
                    : `${port.label} already contains work. Replace this input? Other inputs and settings will be kept.`;
                body.append(el('p', question));
                button('Replace input', async () => {
                    try { await T.transfer(value, id, { replace: true }); finish(); }
                    catch (error) { body.append(el('p', error.message, 'work-error')); }
                }, body);
                button('Cancel', close, body).focus();
            } else finish();
        } catch (error) {
            if (dialog.open) $('work-picker-body').prepend(el('p', error.message, 'work-error'));
            else if (fromOutside) throw error;
        }
    }
    function openWorkspaceButton(host, load, status, onOpen) {
        const control = button('Open workspace', async () => {
            control.disabled = true;
            status.textContent = '';
            try {
                const file = await load();
                if (!file || !control.isConnected) return;
                const destination = T.input('polyglot.open');
                if (!destination.available()) activatePolyglot({ navigate: false, announce: false });
                await send(file, destination.id, control, onOpen);
            } catch (error) {
                status.textContent = error.message || 'Could not open this workspace.';
            } finally { control.disabled = false; }
        }, host);
        control.classList.add('work-open-workspace');
    }
    function savedCarriers(body, input, signal) {
        const library = PolyImageLibrary;
        const saved = el('details', null, 'work-saved');
        saved.open = !input;
        const heading = el('summary', 'Saved carriers');
        const status = el('p', null, 'work-status');
        const list = el('div', null, 'work-list');
        status.setAttribute('role', 'status');
        saved.append(heading, status, list);
        body.append(saved);
        let revision = 0;
        const run = async action => {
            status.textContent = '';
            try { await action(); }
            catch (error) { status.textContent = error.message || 'Could not manage saved carriers. Try again.'; }
        };
        refreshSavedCarriers = async () => {
            const request = ++revision;
            try {
                const items = await library.list();
                if (!saved.isConnected || !dialog.open || request !== revision) return;
                releasePreviews(list);
                list.replaceChildren();
                heading.textContent = `Saved carriers · ${items.length}`;
                if (!items.length) list.append(el('p', 'No carrier images saved in this browser.'));
                for (const item of items) {
                    const value = ST3GGWorkflow.fromBytes(item.bytes, item.name, 'Saved carrier', item.type);
                    const { row, controls } = workItem(value, signal);
                    const loadSaved = async () => {
                        const current = await library.get(item.id);
                        if (!saved.isConnected || !dialog.open) return;
                        if (!current) throw new Error('This saved carrier has been deleted.');
                        return ST3GGWorkflow.fromBytes(current.bytes, current.name, 'Saved carrier', current.type);
                    };
                    const useSaved = action => () => run(async () => {
                        const value = await loadSaved();
                        if (value) await action(value);
                    });
                    if (input?.accepts(value)) {
                        button('Use this', useSaved(file => send(file, input.id)), controls);
                    } else if (!input) {
                        if (value.imageArchive) {
                            openWorkspaceButton(controls, loadSaved, status);
                        }
                        button('Download', useSaved(T.download), controls);
                    }
                    button('Delete', () => { heading.focus(); void run(() => library.remove(item.id)); }, controls)
                        .setAttribute('aria-label', 'Delete saved carrier ' + item.name);
                    list.append(row);
                }
                if (items.length) button('Clear saved carriers', () => { heading.focus(); void run(library.clear); }, list).classList.add('work-clear');
            } catch { if (saved.isConnected && request === revision) status.textContent = 'Could not load saved carriers. Try again.'; }
        };
        saved.addEventListener('toggle', () => { if (saved.open) void refreshSavedCarriers?.(); });
        void refreshSavedCarriers();
        return saved;
    }
    async function render() {
        const body = clearWork();
        previewController = new AbortController();
        const { signal } = previewController;
        const input = target && T.input(target);
        $('work-picker-title').textContent = input ? input.label : 'Your work';
        const files = T.sources().filter(({ value }) => !input || input.available() && input.accepts(value));
        let saved;
        const toolbar = el('div', null, 'work-toolbar');
        toolbar.append(el('h3', input ? 'Compatible work' : 'Current work'));
        body.append(toolbar);
        const upload = el('label', input ? 'Choose file…' : 'Add file…', 'btn btn-secondary work-upload');
        const picker = el('input'); picker.type = 'file';
        if (input?.accept) picker.accept = input.accept;
        picker.onchange = async () => {
            if (!picker.files[0]) return;
            try {
                const value = await ST3GGWorkflow.fromFile(picker.files[0], 'Uploaded file');
                if (!picker.isConnected || signal.aborted) return;
                if (input && !input.accepts(value)) throw new Error('This file is incompatible with the selected input.');
                T.publish('upload:' + value.name, value);
                if (input) await send(value); else { await render(); body.querySelector('.work-upload input')?.focus(); }
            } catch (error) { if (!signal.aborted) toolbar.after(el('p', error.message, 'work-error')); }
            finally { picker.value = ''; }
        };
        upload.append(picker); toolbar.append(upload);
        if (!files.length) body.append(el('p', input ? 'No compatible work yet. Choose a file or create a result in another tool.' : 'Uploaded files and completed results appear here.', 'work-empty'));
        for (const { id, value } of files) {
            const { row, controls } = workItem(value, signal);
            if (input) button('Use this', () => send(value), controls);
            else {
                T.mount(controls, () => value);
                button('Download', () => T.download(value), controls);
                if (value.blob.type.startsWith('image/')) {
                    const status = el('p', null, 'work-status');
                    status.setAttribute('role', 'status');
                    row.append(status);
                    const save = button(value.imageArchive ? 'Save image + ZIP' : 'Save carrier', async () => {
                        save.disabled = true;
                        status.textContent = '';
                        try {
                            await PolyImageLibrary.save(value.name, new Uint8Array(await value.blob.arrayBuffer()), value.blob.type);
                            status.textContent = 'File saved in this browser.';
                            if (saved?.isConnected) saved.open = true;
                        } catch (error) {
                            status.textContent = error.message || 'Could not save this carrier. Try again.';
                        } finally { save.disabled = false; }
                    }, controls);
                }
                button('Remove', async () => {
                    T.forget(id);
                    await render();
                    (body.querySelector('.work-preview-trigger') || body.querySelector('.work-upload input'))?.focus();
                }, controls);
            }
            body.append(row);
        }
        if (!input || input.accepts(T.artifact({ blob: new Blob([], { type: 'image/png' }) }))) saved = savedCarriers(body, input, signal);
    }
    function open(id = null) {
        target = id; lastFocus = document.activeElement;
        if (!dialog.open) dialog.showModal();
        render().catch(error => $('work-picker-body').append(el('p', error.message, 'work-error')));
    }
    function inputButton(host, id, label = 'Use existing…') {
        const b = button(label, () => open(id), host); b.classList.add('work-reuse'); return b;
    }
    document.addEventListener('DOMContentLoaded', () => {
        const bar = el('div', null, 'workflow-bar'); bar.id = 'workflow-bar';
        const scope = el('div'); scope.append(el('strong', '', 'workflow-name'), el('p', '', 'workflow-description'));
        bar.append(scope); button('Your work · 0', () => open(), bar).id = 'work-count';
        document.querySelector('.tabs').after(bar);
        const refresh = () => {
            const tab = document.querySelector('.tabs .tab.active')?.dataset.tab || 'encode';
            const [name, description = ''] = descriptions[tab] || descriptions.encode;
            bar.querySelector('strong').textContent = name;
            const descriptionElement = bar.querySelector('.workflow-description');
            descriptionElement.textContent = description;
            descriptionElement.hidden = !description;
            $('work-count').textContent = `Your work · ${T.sources().length}`;
        };
        document.querySelectorAll('.tabs .tab').forEach(tab => tab.addEventListener('click', refresh));
        document.addEventListener('st3gg-work-changed', refresh); refresh();
        document.addEventListener(PolyImageLibrary.changeEvent, () => { if (dialog?.open) void refreshSavedCarriers?.(); });
        dialog = el('dialog', null, 'work-picker'); dialog.id = 'work-picker'; dialog.setAttribute('aria-labelledby', 'work-picker-title');
        const heading = el('div', null, 'work-picker-heading'), title = el('h2', 'Your work'); title.id = 'work-picker-title';
        heading.append(title); button('Close', close, heading).autofocus = true;
        const body = el('div'); body.id = 'work-picker-body'; dialog.append(heading, body); document.body.append(dialog);
        dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
        dialog.addEventListener('close', () => { if (!dialog.open) clearWork(); });
        dialog.addEventListener('click', event => { if (event.target === dialog) { const r = dialog.getBoundingClientRect(); if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) close(); } });
    });
    window.ST3GGWorkbench = Object.freeze({ open, inputButton, mountCarrierArchive, releasePreviews });
})();
