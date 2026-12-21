/* Integrates the existing ST3GG encoders without using their shared tab state. */
(function () {
    'use strict';
    const C = PolyCore, encoder = new TextEncoder();
    const methods = {
        none: { title: 'Preserve image bytes / no new payload', fields: [] },
        LSB: { title: 'LSB · PNG', fields: [['channels', 'Channels', ['RGB','R','G','B','RG','RB','GB']], ['bits', 'Bits per channel', [1,2,3,4,5,6,7,8]]] },
        SPECTER: { title: 'SPECTER · PNG', fields: [['steps', 'Channel steps (JSON)', '[{"channels":[0],"bits":1},{"channels":[1,2],"bits":1}]'], ['password', 'Password', ''], ['density', 'Density %', [100,75,50,25]], ['encryption', 'Encryption', ['none','xor','ghost']]] },
        DCT: { title: 'DCT · PNG', fields: [['robustness', 'Robustness', ['medium','high','low']], ['blockSize', 'Block size', [8,16]]] },
        F5: { title: 'F5 · JPEG', fields: [['password', 'Password', ''], ['quality', 'JPEG quality', [0.95,0.9,0.85,1]]] },
        PVD: { title: 'PVD · PNG', fields: [['direction', 'Direction', ['horizontal','vertical','both']], ['rangeType', 'Range table', ['wu-tsai','wide','narrow']]] },
        SPREAD: { title: 'Spread spectrum · PNG', fields: [['password', 'Password', ''], ['spreadFactor', 'Spread factor', [16,32,64,8]], ['strength', 'Strength', [2,4,8,16]]] },
        PALETTE: { title: 'Palette · PNG (index mode)', fields: [['numColors', 'Colors', [256,128,64,32]], ['mode', 'Mode', ['index']]] },
        CHROMA: { title: 'Chroma · PNG (YCbCr)', fields: [['colorSpace', 'Color space', ['ycbcr']], ['channel', 'Channel', ['both','cb','cr']], ['intensity', 'Intensity', [2,1,3,5]], ['pattern', 'Pattern', ['sequential','checkerboard','edges']]] },
        PNGCHUNK: { title: 'PNG chunk · PNG', fields: [['chunkType', 'Chunk type', ['tEXt','iTXt','zTXt']], ['keyword', 'Keyword', 'Comment']] }
    };
    let root = C.layer(), controller = null;
    function status(message) { window.PolyFlow.status(message); }
    function download(bytes, name) {
        const url = URL.createObjectURL(new Blob([bytes])), a = document.createElement('a');
        a.href = url; a.download = name.split('/').pop(); a.click(); setTimeout(() => URL.revokeObjectURL(url), 30000);
    }
    async function bytesOf(file) {
        return new Uint8Array(await file.arrayBuffer());
    }
    async function canvasOf(bytes) {
        if (!C.format(bytes)) throw new Error('This workspace supports PNG and JPEG carriers.');
        const url = URL.createObjectURL(new Blob([bytes]));
        try {
            const img = new Image(); img.src = url; await img.decode();
            const canvas = document.createElement('canvas'); canvas.width = img.naturalWidth; canvas.height = img.naturalHeight;
            canvas.getContext('2d').drawImage(img, 0, 0); return canvas;
        } finally { URL.revokeObjectURL(url); }
    }
    async function canvasBytes(canvas, mime = 'image/png', quality = 0.95) {
        const blob = await new Promise(resolve => canvas.toBlob(resolve, mime, quality));
        if (!blob) throw new Error('Browser could not encode the carrier.');
        return new Uint8Array(await blob.arrayBuffer());
    }
    function options(node) {
        const method = methods[node.settings.method], out = {};
        for (const [key, , def] of method.fields) out[key] = node.settings.options[key] ?? (Array.isArray(def) ? def[0] : def);
        return out;
    }
    function steps(value) {
        const list = JSON.parse(value);
        if (!Array.isArray(list) || !list.length || list.some(s => !Array.isArray(s.channels) || !s.channels.length ||
            s.channels.some(c => !Number.isInteger(c) || c < 0 || c > 2) || !Number.isInteger(s.bits) || s.bits < 1 || s.bits > 8))
            throw new Error('SPECTER steps require RGB channel numbers 0–2 and bits 1–8.');
        return list;
    }
    async function decodePayload(node, bytes, canvas) {
        const o = options(node);
        switch (node.settings.method) {
            case 'LSB': return decode(canvas, o.channels, +o.bits);
            case 'SPECTER': return channelCipherDecode(canvas, steps(o.steps), o.password);
            case 'DCT': return dctDecode(canvas, +o.blockSize);
            case 'F5': return f5ForCanvas(o.password, canvas).extract(bytes);
            case 'PVD': return pvdDecode(canvas, o.direction, o.rangeType);
            case 'SPREAD': return spreadDecode(canvas, o.password, +o.spreadFactor);
            case 'PALETTE': return paletteDecode(canvas, o.mode);
            case 'CHROMA': return chromaDecode(canvas, o.colorSpace, o.channel, +o.intensity, o.pattern);
            case 'PNGCHUNK': return pngChunkDecode(bytes, o.chunkType, o.keyword);
            default: throw new Error('Choose a method and its settings for decoding.');
        }
    }
    function f5ForCanvas(password, canvas) {
        // Preserve the library's existing random-stream prefix while expanding its
        // allocation for larger carriers instead of inheriting a fixed pixel ceiling.
        const paddedPixels = Math.ceil(canvas.width / 8) * 8 * Math.ceil(canvas.height / 8) * 8;
        return new f5stego(encoder.encode(password), Math.max(4096 * 4096, paddedPixels * 3));
    }
    const adapter = {
        validateImage: canvasOf,
        async encode(node, signal) {
            C.check(signal);
            if (node.settings.method === 'none') return { bytes: node.image, status: 'No new image payload; image bytes preserved.' };
            const canvas = await canvasOf(node.image), o = options(node);
            const data = node.settings.filePayload ?? encoder.encode(node.settings.payload);
            if (!data.length) throw new Error('Supply a text or file payload.');
            let bytes;
            switch (node.settings.method) {
                case 'LSB': await encode(canvas, data, o.channels, +o.bits); break;
                case 'SPECTER':
                    if (o.encryption !== 'none' && !o.password) throw new Error('Supply an encryption password.');
                    await channelCipherEncode(canvas, data, steps(o.steps), { key: o.password, encrypt: o.encryption === 'xor', ghost: o.encryption === 'ghost', density: +o.density, balance: false }); break;
                case 'DCT': await dctEncode(canvas, data, o.robustness, +o.blockSize); break;
                case 'F5':
                    if (!o.password) throw new Error('F5 requires a password.');
                    bytes = f5ForCanvas(o.password, canvas).embed(await canvasBytes(canvas, 'image/jpeg', +o.quality), data); break;
                case 'PVD': await pvdEncode(canvas, data, o.direction, o.rangeType); break;
                case 'SPREAD': await spreadEncode(canvas, data, o.password, +o.spreadFactor, +o.strength); break;
                case 'PALETTE': await paletteEncode(canvas, data, +o.numColors, o.mode); break;
                case 'CHROMA': await chromaEncode(canvas, data, o.colorSpace, o.channel, +o.intensity, o.pattern); break;
                case 'PNGCHUNK': bytes = await pngChunkEncode(canvas, data, o.chunkType, o.keyword); break;
            }
            bytes = bytes || await canvasBytes(canvas);
            C.check(signal); await C.tick();
            const recovered = await decodePayload(node, bytes, await canvasOf(bytes));
            if (!recovered || !C.equal(data, recovered)) throw new Error('Image payload round-trip failed. Try different method settings or a larger carrier. No build was committed.');
            return { bytes, status: `${node.settings.method} payload decoded and byte-verified (${data.length} bytes).` };
        }
    };
    async function busy(fn, { rethrow = false } = {}) {
        if (controller) return;
        controller = new AbortController();
        window.PolyFlow.setBusy(true);
        try { return await fn(controller.signal); }
        catch (error) {
            window.PolyFlow.error(error.message);
            if (rethrow) throw error;
        } finally {
            controller = null;
            window.PolyFlow.setBusy(false);
        }
    }
    function hasUnsavedWorkspace() { return window.PolyFlow.workflow.hasProject(); }
    function textDraft(entry) {
        if (!entry.bytes) return null;
        try {
            const original = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(entry.bytes);
            if (/[\x00-\x08\x0e-\x1f]/.test(original)) return null;
            const bom = original.startsWith('\ufeff'), text = original.slice(bom ? 1 : 0);
            return { text: text.replace(/\r\n?/g, '\n'), bom, eol: text.includes('\r\n') ? '\r\n' : text.includes('\r') ? '\r' : '\n' };
        } catch { return null; }
    }
    function saveText(node, entry, value) {
        const original = textDraft(entry);
        if (!original) throw new Error('This file cannot be edited as UTF-8 text.');
        if (value === original.text) return;
        entry.bytes = encoder.encode((original.bom ? '\ufeff' : '') + value.replace(/\n/g, original.eol));
        entry.raw = null;
        entry.issue = '';
        C.dirty(node);
    }
    async function importFile(file, { replace = false } = {}) {
        if (!replace && hasUnsavedWorkspace() && !confirm('Replace the current workspace with this image? Download any work you want to keep first.')) return;
        const imported = await busy(async signal => {
            const limits = window.ST3GGProcessingLimits?.get().zip || C.importLimits;
            const maxMiB = limits.fileBytes / (1024 ** 2);
            if (file.size > limits.fileBytes) throw new Error("This file exceeds the " + maxMiB + " MiB limit in Configuration.");
            const imported = await C.open(await bytesOf(file), file.name, canvasOf, signal, status, limits);
            C.check(signal);
            root = imported;
            window.PolyFlow?.projectLoaded();
            status('Opened image and archive. Existing image bytes are preserved.');
            return imported;
        }, { rethrow: replace });
        if (replace && !imported) throw new Error('The workspace could not be opened. Check its import message and try again.');
        return imported;
    }
    document.addEventListener('DOMContentLoaded', () => {
        window.PolyFlow.init({
            adapter, canvasOf, canvasBytes, bytesOf, busy, textDraft, saveText, importFile, download,
            getRoot: () => root,
            replaceRoot: node => { root = node; },
            cancel: () => controller?.abort()
        });
        window.addEventListener('beforeunload', event => {
            if (hasUnsavedWorkspace()) { event.preventDefault(); event.returnValue = ''; }
        });
    });
    // Exposed for reproducible browser validation, independent of the UI.
    window.PolyWorkspace = { adapter, canvasOf, canvasBytes, methods, options, textDraft, decodePayload };
})();
