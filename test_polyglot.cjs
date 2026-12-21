/* Run with Node >=22 and Chrome. Uses a real headless browser, no npm dependencies. */
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const os = require('node:os');
const { spawn, execFileSync } = require('node:child_process');
const assert = require('node:assert/strict');
require('./polyglot-core.js');
const C = global.PolyCore;
const outputDir = path.join(__dirname, '.polyglot-test');
fs.mkdirSync(outputDir, { recursive: true });
async function coreTests() {
    const enc = new TextEncoder(), image = new Uint8Array([137,80,78,71,13,10,26,10]);
    const entries = [{ name: 'AGENTS.md', bytes: enc.encode('inert\r\ntext\r\n') }, { name: 'docs/', bytes: new Uint8Array() }, { name: 'docs/file.bin', bytes: new Uint8Array([0,255,1]) }];
    const bytes = await C.writeZip(entries, image), read = await C.readZip(bytes);
    assert(C.equal(read.image, image)); assert(C.equal(read.entries[0].bytes, entries[0].bytes));
    // ZIP offsets relative to the appended archive are accepted on import.
    const relative = C.concat([image, await C.writeZip(entries)]);
    assert.equal((await C.readZip(relative)).entries.length, 3);
    await assert.rejects(C.readZip(new Uint8Array([80,75,3,4])), /directory/);
    const corrupt = bytes.slice(); corrupt[image.length + 30 + 'AGENTS.md'.length] ^= 1;
    assert.match((await C.readZip(corrupt)).entries[0].issue, /CRC/);
    assert.throws(() => C.collision(entries, 'docs/file.bin'), /collision/);
    assert.throws(() => C.collision(entries, 'docs'), /collision/);
    assert.throws(() => C.path('../escape'), /relative path/);
    const cancel = new AbortController(); cancel.abort();
    await assert.rejects(C.writeZip(entries, image, cancel.signal), /Cancelled/);
    const opaque = [{ name: 'encrypted.bin', bytes: null, raw: {
        flags: 9, method: 99, crc: 0, size: 10, packed: new Uint8Array([1,2,3]), version: 51,
        localExtra: new Uint8Array([1,153,0,0]), centralExtra: new Uint8Array([1,153,0,0])
    } }];
    const re = await C.readZip(await C.writeZip(opaque, image));
    assert.match(re.entries[0].issue, /Encrypted/);
    assert.equal(re.entries[0].raw.flags & 8, 8);
    assert(C.equal(re.entries[0].raw.localExtra, opaque[0].raw.localExtra));
    const plain = enc.encode('Deflated UTF-8 payload: repeated repeated repeated');
    const deflated = [{ name: 'compressed.txt', raw: { flags: 0x800, method: 8, size: plain.length, crc: C.crc(plain), packed: new Uint8Array(require('node:zlib').deflateRawSync(plain)) } }];
    assert(C.equal((await C.readZip(await C.writeZip(deflated, image))).entries[0].bytes, plain));
    console.log('PASS: ZIP offsets, CRC, collisions, cancellation, opaque metadata preservation.');
}
async function main() {
    await coreTests();
    const server = http.createServer((req, res) => {
        const target = path.resolve(__dirname, '.' + decodeURIComponent(req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0]));
        if (!target.startsWith(__dirname + path.sep)) { res.writeHead(403).end(); return; }
        fs.readFile(target, (error, data) => {
            if (error) { res.writeHead(404).end(); return; }
            res.setHeader('Content-Type', target.endsWith('.js') ? 'text/javascript' : target.endsWith('.css') ? 'text/css' : target.endsWith('.html') ? 'text/html' : 'application/octet-stream');
            res.end(data);
        });
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port, profile = fs.mkdtempSync(path.join(os.tmpdir(), 'st3gg-poly-test-'));
    const chromePath = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
    const chrome = spawn(chromePath, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { windowsHide: true });
    let socket;
    try {
        const endpoint = await new Promise((resolve, reject) => {
            let stderr = '';
            const timer = setTimeout(() => reject(new Error('Chrome startup timed out')), 20000);
            chrome.on('error', reject);
            chrome.stderr.on('data', data => {
                stderr += data;
                const match = stderr.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/);
                if (match) { clearTimeout(timer); resolve(match[1]); }
            });
        });
        console.log('Chrome debugger port:', endpoint);
        const targets = await (await fetch(`http://127.0.0.1:${endpoint}/json`, { signal: AbortSignal.timeout(10000) })).json();
        socket = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
        await new Promise((resolve, reject) => {
            const timeout = setTimeout(() => reject(new Error('Debugger WebSocket timed out')), 10000);
            socket.addEventListener('open', () => { clearTimeout(timeout); resolve(); }, { once: true });
            socket.addEventListener('error', () => { clearTimeout(timeout); reject(new Error('Debugger WebSocket failed')); }, { once: true });
        });
        let serial = 0; const pending = new Map(), errors = [];
        socket.onmessage = event => {
            const message = JSON.parse(event.data);
            if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails.text);
            if (!message.id) return;
            const p = pending.get(message.id); pending.delete(message.id);
            if (message.error) p.reject(new Error(JSON.stringify(message.error))); else p.resolve(message.result);
        };
        function call(method, params = {}) {
            return new Promise((resolve, reject) => {
                const id = ++serial;
                const timer = setTimeout(() => { pending.delete(id); reject(new Error('Debugger timeout: ' + method)); }, 120000);
                pending.set(id, { resolve: value => { clearTimeout(timer); resolve(value); }, reject: error => { clearTimeout(timer); reject(error); } });
                socket.send(JSON.stringify({ id, method, params }));
            });
        }
        async function evaluate(expression) {
            const result = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
            if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || JSON.stringify(result.exceptionDetails));
            return result.result.value;
        }
        await call('Runtime.enable'); await call('Page.enable');
        await call('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
        await call('Page.navigate', { url: `http://127.0.0.1:${port}` });
        for (let i = 0; i < 100; i++) {
            if (await evaluate("!!window.PolyWorkspace && document.readyState === 'complete'")) break;
            await new Promise(resolve => setTimeout(resolve, 100));
        }
        console.log('Browser:', await evaluate('navigator.userAgent'));
        const result = await evaluate(`(async () => {
            const C = PolyCore, W = PolyWorkspace, enc = new TextEncoder();
            const checks = [];
            function ok(value, label) { if (!value) throw new Error(label); checks.push(label); }
            const canvas = document.createElement('canvas'); canvas.width = canvas.height = 256;
            const ctx = canvas.getContext('2d'), pixels = ctx.createImageData(256,256);
            let seed = 42;
            for (let i=0; i<pixels.data.length; i+=4) {
                for (let j=0;j<3;j++) { seed = (seed*1664525+1013904223)>>>0; pixels.data[i+j] = seed>>>24; }
                pixels.data[i+3] = 255;
            }
            ctx.putImageData(pixels,0,0);
            const carrier = await W.canvasBytes(canvas), payload = 'Nested test payload';
            const methodResults = {};
            for (const method of Object.keys(W.methods).filter(x=>x!=='none')) {
                const node = C.layer(method === 'F5' ? 'test.jpg' : 'test.png', carrier);
                node.settings = {method, payload, options: {password:'test-password'}};
                node.imageDirty = true;
                try { const out = await W.adapter.encode(node); methodResults[method] = out.status; }
                catch (e) { methodResults[method] = 'BLOCKED: '+e.message; }
            }
            const root = C.layer('outer.png', carrier);
            root.settings = {method:'LSB',payload,options:{channels:'RGB',bits:1}}; root.imageDirty=true;
            const a=C.layer('branch-a.png',carrier), b=C.layer('branch-b.png',carrier), deep=C.layer('deeper.png',carrier);
            a.parent=root; b.parent=root; deep.parent=a;
            a.settings={method:'PNGCHUNK',payload:'branch payload',options:{}}; a.imageDirty=true;
            b.settings={method:'SPECTER',payload:'private branch',options:{password:'secret',encryption:'ghost'}}; b.imageDirty=true;
            root.entries=[{name:'AGENTS.md',bytes:enc.encode('Do not execute.\\r\\n'),kind:'file'},
                {name:'data.bin',bytes:new Uint8Array([0,255,14,33]),kind:'file'},
                {name:a.name,child:a,kind:'layer'},{name:b.name,child:b,kind:'layer'}];
            a.entries=[{name:deep.name,child:deep,kind:'layer'}];
            deep.entries=[{name:'README.md',bytes:enc.encode('original\\r\\n'),kind:'file'}];
            b.entries=[{name:'ordinary.png',bytes:carrier,kind:'file'}];
            const built=await C.build(root,W.adapter);
            const jpeg=C.layer('f5.jpg',carrier); jpeg.settings={method:'F5',payload:'jpeg payload',options:{password:'jpeg-password'}}; jpeg.imageDirty=true;
            jpeg.entries=[{name:'README.md',bytes:enc.encode('jpeg archive'),kind:'file'}];
            const jpegOutput=await C.build(jpeg,W.adapter);
            ok((await C.open(jpegOutput,'f5.jpg',W.canvasOf)).entries.length===1,'JPEG polyglot build and reopen');
            const reopened=await C.open(built,'outer.png',W.canvasOf);
            const ra=reopened.entries.find(e=>e.child?.name==='branch-a.png').child;
            const rb=reopened.entries.find(e=>e.child?.name==='branch-b.png').child;
            const rd=ra.entries[0].child, oldSibling=rb.original.slice(), oldImage=reopened.image.slice(), oldA=ra.image.slice();
            ok(rb.entries[0].kind==='file','ordinary image remains ordinary');
            ok(reopened.entries.filter(e=>e.child).length===2 && rd.entries.length===1,'branching discovery');
            rd.entries[0].bytes=enc.encode('edited deeply\\r\\n'); C.dirty(rd);
            const rebuilt=await C.build(reopened,W.adapter);
            ok(C.equal(rb.original,oldSibling),'untouched sibling byte-identical');
            ok(C.equal(reopened.image,oldImage) && C.equal(ra.image,oldA),'ancestor image bytes unchanged');
            const again=await C.open(rebuilt,'outer.png',W.canvasOf);
            ok(new TextDecoder().decode(again.entries[2].child.entries[0].child.entries[0].bytes)==='edited deeply\\r\\n','deep text edit recovered');
            ok(C.equal(again.entries[1].bytes,new Uint8Array([0,255,14,33])),'ordinary binary unchanged');
            ok(new TextDecoder().decode(await decode(await W.canvasOf(again.image),'RGB',1))===payload,'outer image payload intact');
            // Iterative processing has no Matryoshka limit.
            const many=C.layer('depth0.png',carrier); let current=many;
            for(let i=1;i<=16;i++) { const next=C.layer('depth'+i+'.png',carrier); next.parent=current; current.entries=[{name:next.name,child:next,kind:'layer'}]; current=next; }
            const manyBytes=await C.build(many,W.adapter); let opened=await C.open(manyBytes,many.name,W.canvasOf), depth=0;
            while(opened.entries[0]?.child) {depth++;opened=opened.entries[0].child;}
            ok(depth===16,'16 nested edges exceed old depth limit');
            const cancelled=C.layer('cancel.png',carrier); cancelled.entries=[{name:'x',bytes:enc.encode('x')}];
            const ac=new AbortController();
            try {await C.build(cancelled,W.adapter,ac.signal,()=>ac.abort()); throw new Error('did not cancel');}
            catch(e) {ok(e.message.includes('Cancelled') && cancelled.original===null && cancelled.dirty,'cancel leaves edits uncommitted');}
            const failure=C.layer('bad-extension.jpg',carrier), staged=C.layer('valid.png',carrier); staged.parent=failure;
            failure.entries=[{name:staged.name,child:staged,kind:'layer'}];
            try {await C.build(failure,W.adapter); throw new Error('did not reject');}
            catch(e) {ok(e.message.includes('filename') && staged.original===null && staged.dirty,'failed outer validation does not commit children');}
            const bomEntry={bytes:enc.encode('\\ufeffone\\r\\ntwo\\r\\n')};
            W.textDraft(bomEntry); ok(C.equal(bomEntry.bytes,enc.encode('\\ufeffone\\r\\ntwo\\r\\n')),'opening BOM/CRLF text preserves bytes');
            const b64 = bytes => {let s=''; for(const b of bytes)s+=String.fromCharCode(b);return btoa(s);};
            const sizeMap=PolySize.measure(reopened);
            ok(sizeMap.total===rebuilt.length && sizeMap.parts.reduce((sum,part)=>sum+part.bytes,0)===rebuilt.length,'size map matches output without double-counting descendants');
            for(const record of sizeMap.records.values()) {
                ok(record.parts.reduce((sum,part)=>sum+part.bytes,0)===record.total,'layer size contributions sum to its actual byte size');
                for(const part of record.parts)if(part.child)ok(part.bytes===part.child.total,'stored child contribution matches child output');
            }
            const fixtures = [];
            for (const definition of PolyDemos.catalog) {
                const fixture = await PolyDemos.create(definition.id, {core:C,adapter:W.adapter,canvasBytes:W.canvasBytes,canvasOf:W.canvasOf,decodePayload:W.decodePayload});
                if (definition.id === 'reopen-edit') {
                    const deepest = PolyDemos.find(fixture.root,['branch-a.png','deeper.png']);
                    deepest.entries[0].bytes = enc.encode('Saved deep demo edit\\r\\n'); C.dirty(deepest);
                }
                const bytes = await C.build(fixture.root,W.adapter);
                if (fixture.verify) ok((await fixture.verify(fixture.root)).length===4,'reopen demo verifies byte and payload preservation');
                const loaded = await C.open(bytes,fixture.root.name,W.canvasOf);
                ok(loaded.entries.length===fixture.root.entries.length,definition.id+' fixture builds and reopens');
                fixtures.push({id:definition.id,bytes:b64(bytes)});
            }
            return {checks,methodResults,original:b64(built),rebuilt:b64(rebuilt),jpeg:b64(jpegOutput),fixtures};
        })()`);
        fs.writeFileSync(path.join(outputDir, 'outer.png'), Buffer.from(result.original, 'base64'));
        fs.writeFileSync(path.join(outputDir, 'rebuilt.png'), Buffer.from(result.rebuilt, 'base64'));
        fs.writeFileSync(path.join(outputDir, 'f5.jpg'), Buffer.from(result.jpeg, 'base64'));
        for(const fixture of result.fixtures) fs.writeFileSync(path.join(outputDir, fixture.id+'.png'),Buffer.from(fixture.bytes,'base64'));
        console.log(JSON.stringify({ checks: result.checks, methods: result.methodResults }, null, 2));
        // Exercise the current editor against the branching fixture built above.
        const editedName = 'workspace-edit-' + Date.now() + '.png';
        const downloadDir = path.join(outputDir, 'downloads');
        await call('Browser.setDownloadBehavior', {behavior:'allow', downloadPath:downloadDir});
        async function waitFor(expression, label) {
            for (let attempt = 0; attempt < 160; attempt++) {
                if (await evaluate(expression)) return;
                await new Promise(resolve => setTimeout(resolve, 50));
            }
            throw new Error(label);
        }
        await evaluate(`(async () => {
            activatePolyglot({navigate:true, announce:false});
            const data = await (await fetch('/.polyglot-test/outer.png')).arrayBuffer();
            const file = new File([data], ${JSON.stringify(editedName)}, {type:'image/png'});
            const click = HTMLInputElement.prototype.click;
            HTMLInputElement.prototype.click = function () {
                if (this.type !== 'file') return click.call(this);
                const selection = new DataTransfer();
                selection.items.add(file);
                this.files = selection.files;
                this.dispatchEvent(new Event('change'));
            };
            try {
                [...document.querySelectorAll('.nw-header-actions button')]
                    .find(button => button.textContent === 'Import image + ZIP…').click();
            } finally {
                HTMLInputElement.prototype.click = click;
            }
        })()`);
        await waitFor('document.querySelectorAll(".nw-node").length === 4', 'Import did not render all four layers');
        await evaluate(`(() => {
            document.querySelector('.nw-node[aria-label="Select deeper.png"]').click();
            window.openDeepNote = () => [...document.querySelectorAll('.nw-inspector .nw-file-name')]
                .find(button => button.textContent === 'README.md').click();
            openDeepNote();
            const contents = document.querySelector('.nw-file-text');
            if (contents.value.trim() !== 'original') throw new Error('Imported note is missing');
            contents.value = 'Edited in the workspace\\n';
            contents.dispatchEvent(new Event('input'));
            document.querySelector('.nw-editor [aria-label="Close editor"]').click();
            openDeepNote();
            if (document.querySelector('.nw-file-text').value.trim() !== 'Edited in the workspace') {
                throw new Error('Closing the file editor lost its draft');
            }
            [...document.querySelectorAll('.nw-editor button')]
                .find(button => button.textContent === 'Save to deeper.png ZIP').click();
            if (document.querySelector('#nw-primary').textContent !== 'Build & download') {
                throw new Error('Saving the draft did not make the updated archive buildable');
            }
            document.querySelector('#nw-primary').click();
        })()`);
        const editedPath = path.join(downloadDir, editedName);
        for (let attempt = 0; attempt < 160 && !fs.existsSync(editedPath); attempt++) {
            await new Promise(resolve => setTimeout(resolve, 50));
        }
        assert(fs.existsSync(editedPath), 'Workspace did not download the rebuilt archive');
        const original = await C.readZip(new Uint8Array(Buffer.from(result.original, 'base64')));
        const edited = await C.readZip(new Uint8Array(fs.readFileSync(editedPath)));
        const entry = (zip, name) => zip.entries.find(item => item.name === name).bytes;
        assert(C.equal(original.image, edited.image), 'Archive edits changed the outer image');
        assert(C.equal(entry(original, 'branch-b.png'), entry(edited, 'branch-b.png')), 'Archive edits changed the untouched sibling');
        const branch = await C.readZip(entry(edited, 'branch-a.png'));
        const deep = await C.readZip(entry(branch, 'deeper.png'));
        assert.equal(new TextDecoder().decode(entry(deep, 'README.md')).trim(), 'Edited in the workspace');

        await evaluate(`document.querySelector('[aria-label="Inspect detailed size map"]').click()`);
        assert(await evaluate('document.querySelectorAll(".nw-editor .nw-size-layer").length === 4'), 'Size map should list every layer');
        await call('Emulation.setDeviceMetricsOverride', {width:390, height:844, deviceScaleFactor:1, mobile:false});
        assert(await evaluate('document.querySelector("#nw-root").getBoundingClientRect().right <= innerWidth + 1'), 'Workspace overflows on mobile');
        assert.deepEqual(errors, []);
        console.log('PASS: Chrome workspace import, draft retention, nested editing, export, size map and responsive bounds.');
        execFileSync(process.env.PYTHON || 'python', ['-c', `
import io, zipfile
from pathlib import Path
from PIL import Image
base=Path(${JSON.stringify(outputDir)})
def inspect(data):
    image=Image.open(io.BytesIO(data)); image.load()
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        assert z.testzip() is None
        for name in z.namelist():
            raw=z.read(name)
            if raw[:4] in (b'\\x89PNG', b'\\xff\\xd8\\xff\\xe0') and zipfile.is_zipfile(io.BytesIO(raw)): inspect(raw)
for name in ('outer.png','rebuilt.png','f5.jpg','image-archive.png','branches.png','reopen-edit.png','techniques.png'): inspect((base/name).read_bytes())
inspect((base/'downloads'/${JSON.stringify(editedName)}).read_bytes())
with zipfile.ZipFile(base/'rebuilt.png') as z:
    with zipfile.ZipFile(io.BytesIO(z.read('branch-a.png'))) as a:
        with zipfile.ZipFile(io.BytesIO(a.read('deeper.png'))) as d:
            assert d.read('README.md') == b'edited deeply\\r\\n'
print('PASS: Python zipfile extraction and Pillow image decoding at every layer.')
`], { stdio: 'inherit' });
    } finally {
        socket?.close(); chrome.kill(); server.close();
        // Temporary Chrome profiles are intentionally left to OS temp cleanup.
    }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
