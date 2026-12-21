/* Self-contained, isolated browser checks. Node 22+, installed Chrome. No dependencies or paid requests. */
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const http = require('node:http');
(async () => {
    const root = path.resolve(__dirname, '..'), profile = await fs.mkdtemp(path.join(os.tmpdir(), 'st3gg-local-data-'));
    const server = http.createServer(async (req, res) => {
        try {
            const file = path.resolve(root, '.' + decodeURIComponent(new URL(req.url, 'http://localhost').pathname));
            if (!file.startsWith(root + path.sep)) { res.writeHead(403); return res.end(); }
            res.setHeader('Content-Type', ({ '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' })[path.extname(file)] || 'application/octet-stream');
            res.end(await fs.readFile(file));
        } catch { res.writeHead(404); res.end(); }
    });
    await new Promise(resolve => server.listen(process.env.LOCAL_DATA_REGRESSION ? 8775 : 0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${server.address().port}/index.html`;
    const browser = spawn(process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', `--remote-debugging-port=${process.env.LOCAL_DATA_REGRESSION ? 9337 : 0}`, `--user-data-dir=${profile}`, 'about:blank'], { windowsHide: true });
    let socket, checks = 0;
    try {
        const port = await new Promise((resolve, reject) => {
            let log = ''; const timer = setTimeout(() => reject(Error('Chrome startup timed out')), 20000);
            browser.on('error', reject); browser.stderr.on('data', chunk => { log += chunk; const match = log.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/); if (match) { clearTimeout(timer); resolve(match[1]); } });
        });
        const tabs = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
        socket = new WebSocket(tabs.find(t => t.type === 'page').webSocketDebuggerUrl);
        await new Promise(resolve => { socket.onopen = resolve; });
        let next = 0, onLoad, regression = false; const pending = new Map(), errors = [], remote = [];
        socket.onmessage = event => {
            const message = JSON.parse(event.data);
            if(message.method==='Page.loadEventFired')onLoad?.();
            if (message.method === 'Page.javascriptDialogOpening' && !regression) void call('Page.handleJavaScriptDialog', { accept: true }).catch(()=>{});
            if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text);
            if (message.method === 'Network.requestWillBeSent' && /^https?:/.test(message.params.request.url) && !message.params.request.url.startsWith(`http://127.0.0.1:${server.address().port}/`)) remote.push(message.params.request.url);
            if (message.id) { const result = pending.get(message.id); if (!result) return; pending.delete(message.id); clearTimeout(result.timer); message.error ? result.reject(Error(message.error.message)) : result.resolve(message.result); }
        };
        function call(method, params = {}) { return new Promise((resolve, reject) => { const id = ++next, timer = setTimeout(() => reject(Error('Timeout: ' + method)), 30000); pending.set(id, { resolve, reject, timer }); socket.send(JSON.stringify({ id, method, params })); }); }
        async function evaluate(expression) { const code = `(async()=>{${expression.includes(';') ? expression : 'return (' + expression + ')'}})()`; const result = await call('Runtime.evaluate', { expression: code, awaitPromise: true, returnByValue: true }); if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text); return result.result.value; }
        async function wait(expression) { for (let i = 0; i < 160; i++) { if (await evaluate(expression)) return; await new Promise(resolve => setTimeout(resolve, 100)); } throw Error('Not reached: ' + expression + '\n' + await evaluate('window.ST3GGSession?.status')); }
        async function reload() { const loaded=new Promise(resolve=>{onLoad=resolve});await call('Page.reload');await loaded;onLoad=null;await wait('window.ST3GGSession?.ready'); }
        async function check(expression, label) { const ok=await evaluate(expression);if(!ok)console.log('DEBUG',await evaluate('({status:ST3GGSession.status,field:document.getElementById("encode-text").value})'),errors);assert(ok, label); console.log('PASS', label); checks++; }
        await call('Page.enable'); await call('Runtime.enable'); await call('Network.enable');
        await call('Page.navigate', { url }); await wait('window.ST3GGSession?.ready');
        await check('ST3GGSession.status === "Automatic local saving ready"', 'Fresh session starts without an empty project');
        const specterLocked = `!state.godmodeActive && getComputedStyle(document.getElementById('godmode-tab-btn')).display==='none' &&
            !document.querySelector('.tab-overflow-list [data-tab="godmode"]') && !document.getElementById('godmode-panel').classList.contains('active')`;
        await check(specterLocked, 'SPECTER is hidden on a fresh landing');
        await evaluate(`const db=await new Promise((resolve,reject)=>{const req=indexedDB.open('st3gg-image-library',1);req.onupgradeneeded=()=>req.result.createObjectStore('images',{keyPath:'id'});req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});await new Promise(resolve=>{const tx=db.transaction('images','readwrite');tx.objectStore('images').put({id:'legacy',name:'legacy.png',bytes:new Uint8Array([0,255,1]),created:1});tx.oncomplete=resolve;});db.close();`);
        await reload();
        await check('(await PolyImageLibrary.list()).some(item=>item.name==="legacy.png" && item.bytes[1]===255)', 'Existing carrier library migrates without losing bytes');
        await evaluate(`document.getElementById('encode-text').value='Session secret ✓';document.getElementById('encode-text').dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('carrier-size').value='512';generateCarrier('noise');`);
        await wait('ST3GGSession.active?.revision >= 1 && ST3GGSession.status === "Saved on this device"');
        await evaluate(`
            activateTextLab(); activateMatryoshka(); activatePolyglot({navigate:false,announce:false});
            for(let i=0;i<3;i++) document.getElementById('specter-trigger').click();
        `);
        await wait('document.getElementById("godmode-panel").classList.contains("active")');
        await evaluate('await ST3GGSession.flush();');
        await reload();
        await check(`${specterLocked} && !state.matryoshkaMode && !state.polyglotMode && !textLabUnlocked &&
            ['textlab','polyglot','matryoshka'].every(id=>document.getElementById(id+'-tab-btn').style.display==='none') &&
            document.getElementById('encode-panel').classList.contains('active')`, 'Unlocking empty tools does not reveal them after reload or select a hidden panel');
        await evaluate(`await ST3GGSession.saveAs('Persistence fixture'); window.fixtureProject=ST3GGSession.active.id;`);
        await check('(await ST3GGLocalStore.list("projects")).length===2', 'Save as creates a separate project');
        await evaluate(`activatePolyglot({navigate:false,announce:false});const run=PolyFlow.session.capture();run.root.name='landscape.png';run.root.prompt='A saved image prompt';run.config.brief='Saved brief';run.root.entries.push({name:'notes.txt',kind:'file',bytes:new TextEncoder().encode('Exact attachment ✓')});run.root.image=new Uint8Array(await (await fetch('assets/polyglot/previews/landscape.png')).arrayBuffer());PolyFlow.render();await ST3GGSession.flush();`);
        await check('ST3GGSession.status === "Saved on this device"', 'Layer tree, prompt and binary assets save');
        await evaluate(`window.fixtureRootId=PolyFlow.session.capture().root.id;window.savedId=ST3GGSession.active.id;`);
        await reload();
        await check('document.getElementById("encode-text").value === "Session secret ✓"', 'Draft restores after reload');
        await check('state.polyglotMode && !state.godmodeActive && !state.matryoshkaMode && !textLabUnlocked', 'Saved layers reveal only Image + ZIP among hidden tools');
        await check('state.carrierCanvas?.width===512', 'Generated carrier canvas restores');
        await check('PolyFlow.session.capture().root.prompt === "A saved image prompt" && PolyFlow.session.capture().config.brief === "Saved brief"', 'Layer prompt and configuration restore');
        await check('new TextDecoder().decode(PolyFlow.session.capture().root.entries.find(e=>e.name==="notes.txt").bytes)==="Exact attachment ✓"', 'Attachment bytes survive reload');
        await check('PolyFlow.session.capture().root.entries.filter(e=>e.child).every(e=>e.child.parent===PolyFlow.session.capture().root)', 'Tree parent references survive serialization');
        await check('PolyCore.layer().id>Math.max(...PolyFlow.session.capture().root.entries.filter(e=>e.child).map(e=>e.child.id))', 'New layers cannot collide with recovered IDs');
        await evaluate(`await ST3GGInputPorts.loadInput('decode-image-input',new File([PolyFlow.session.capture().root.image],'carrier.png',{type:'image/png'}));await ST3GGSession.flush();`);
        await reload();
        await check('state.decodePngData?.length>0 && state.decodeCanvas && !state.extractedData', 'Decode restores original bytes without running extraction');
        await evaluate(`document.getElementById('encode-method').value='PNGCHUNK';ST3GGSession.changed();await ST3GGSession.flush();`);
        await reload();
        await check('document.getElementById("encode-method").value==="PNGCHUNK" && !document.getElementById("pngchunk-options").classList.contains("hidden")', 'Restored technique selection also restores its visible controls');
        await evaluate(`document.getElementById('encode-method').value='LSB';updateMethodOptions();const audio=new AudioBuffer({numberOfChannels:1,length:160,sampleRate:16000});audio.getChannelData(0)[7]=0.125;state.audioBuffer=audio;state.encodeMediaType='audio';ST3GGSession.changed();await ST3GGSession.flush();`);
        await reload();
        await check('state.audioBuffer?.getChannelData(0)[7]===0.125 && state.encodeMediaType==="audio"', 'Audio working buffers restore without playback');
        await evaluate(`state.audioBuffer=null;switchToImageMode('encode');`);
        await evaluate(`document.getElementById('encode-text').value='Real encoding after restore';await doEncode();await ST3GGSession.flush();`);
        await check('ST3GGTransfers.sources().some(x=>x.id==="encode.output")', 'Existing encode still works after restore');
        await reload();
        await check('ST3GGTransfers.sources().some(x=>x.id==="encode.output" && x.value.blob.size>0)', 'Reusable outputs survive reload');
        await evaluate(`const plain={password:'do not retain',apiKey:'never export',prompt:'keep this'};const packed=await ST3GGLocalStore.pack(plain);window.codecResult=await ST3GGLocalStore.unpack(packed.data);`);
        await check('codecResult.password===null && codecResult.apiKey===null && codecResult.prompt==="keep this"', 'Password policy strips structured credentials');
        await evaluate(`const packed=await ST3GGLocalStore.pack({a:new Uint8Array([0,255,1]),b:new Uint8Array([0,255,1])});window.assetCount=packed.assets.length;window.binaryResult=await ST3GGLocalStore.unpack(packed.data,id=>packed.assets.find(a=>a.id===id));`);
        await check('assetCount===1 && binaryResult.a[1]===255 && binaryResult.b[2]===1', 'Binary assets deduplicate without changing bytes');
        await evaluate(`const shared={name:'shared'};const a={bytes:new Uint8Array([1]),shared};const b={shared};const packed=await ST3GGLocalStore.pack([a,b]);window.graphResult=await ST3GGLocalStore.unpack(packed.data,id=>packed.assets.find(a=>a.id===id));`);
        await check('graphResult[0].shared===graphResult[1].shared', 'Shared object graphs restore in definition order');
        await evaluate(`const packed=await ST3GGLocalStore.pack({asset:'ordinary user text'});window.referenceCount=ST3GGLocalStore.references(packed.data).size;`);
        await check('referenceCount===0', 'Ordinary project fields cannot be mistaken for binary references');
        await evaluate(`const run=PolyFlow.session.capture(),entry=run.root.entries.find(e=>e.name==='notes.txt');const draft={entry,nodeId:run.root.id,name:entry.name,text:'Unapplied draft',initial:'Exact attachment ✓',creating:false};run.drafts.push([entry,draft]);run.activeFile=draft;run.view='file';PolyFlow.session.restore(run);await ST3GGSession.flush();`);
        await reload();
        await check('PolyFlow.session.capture().activeFile?.text==="Unapplied draft" && new TextDecoder().decode(PolyFlow.session.capture().root.entries.find(e=>e.name==="notes.txt").bytes)==="Exact attachment ✓"', 'Unapplied file drafts restore separately from archive contents');
        await evaluate(`await ST3GGLocalStore.put('meta', {id:'settings',value:{...ST3GGSession.settings,budgetMB:0.00001}});`);
        await reload();
        await evaluate(`window.revisionBeforeSave=ST3GGSession.active.revision;document.getElementById('encode-text').value='Saved with a legacy setting';ST3GGSession.changed();await ST3GGSession.flush();`);
        await check('!Object.hasOwn(ST3GGSession.settings,"budgetMB") && ST3GGSession.active.revision>revisionBeforeSave && !document.getElementById("local-data-budget")', 'A stored legacy budget no longer blocks saves or appears in settings');
        await check('!ST3GGLocalData.limits({quota:1000,usage:799}) && ST3GGLocalData.limits({quota:1000,usage:800}).includes("approaching") && ST3GGLocalData.limits({quota:1000,usage:950}).includes("nearly full")', 'Browser storage warnings trigger at 80 and 95 percent');
        await evaluate(`window.projectBeforeTemporary=ST3GGSession.active.id;window.revBeforeTemporary=ST3GGSession.active.revision;ST3GGSession.temporary(true);document.getElementById('encode-text').value='Temporary only';ST3GGSession.changed();await ST3GGSession.flush();`);
        await check('(await ST3GGLocalStore.get("projects",projectBeforeTemporary)).revision===revBeforeTemporary', 'Temporary session does not persist edits');
        await reload();
        await check('document.getElementById("encode-text").value!=="Temporary only"', 'Temporary content is absent on next visit');
        await evaluate(`window.fixtureDownload=null;HTMLAnchorElement.prototype.click=function(){window.fixtureDownload=fetch(this.href).then(r=>r.blob()).then(blob=>new File([blob],this.download,{type:blob.type}));};await ST3GGSession.exportProject(ST3GGSession.active.id);window.exported=await window.fixtureDownload;await ST3GGSession.importProject(exported);`);
        await check('ST3GGSession.active.name.endsWith("(imported)") && PolyFlow.session.capture().root.prompt==="A saved image prompt"', 'Project ZIP import preserves editable structure as a separate copy');
        await evaluate(`window.beforeBadImport=(await ST3GGLocalStore.list('projects')).length;try{await ST3GGSession.importProject(new File(['bad'],'bad.zip'))}catch(e){window.badImport=true}`);
        await check('badImport && (await ST3GGLocalStore.list("projects")).length===beforeBadImport', 'Malformed imports leave saved projects untouched');
        await evaluate(`const record=await ST3GGLocalStore.get('projects',ST3GGSession.active.id);try{await ST3GGLocalStore.save(record,[],record.revision-1)}catch(e){window.conflict=e.message}`);
        await check('conflict.includes("another tab")', 'Stale project revision cannot overwrite newer data');
        await evaluate(`await ST3GGSession.recordGeneration({prompt:'History prompt',model:'fixture',bytes:new Uint8Array([5,6,7]),status:'complete'});`);
        await check('(await ST3GGLocalStore.list("history")).some(item=>item.name==="fixture")', 'Generation history persists locally');
        await evaluate(`await ST3GGSession.exportProject(ST3GGSession.active.id);await ST3GGSession.importProject(await window.fixtureDownload);`);
        await check('(await ST3GGLocalStore.list("history")).filter(item=>item.project===ST3GGSession.active.id).length===1', 'Project exports include associated generation history');
        await evaluate(`await PolyImageLibrary.save('library-landscape.png',PolyFlow.session.capture().root.image,'image/png');
            const text=new TextEncoder();
            const tree=new Uint8Array(await (await fetch('assets/polyglot/previews/tree.png')).arrayBuffer());
            const nested=await PolyCore.writeZip([{name:'nested.txt',kind:'file',bytes:text.encode('Nested carrier text')}],tree);
            const archive=await PolyCore.writeZip([
                {name:'README.md',kind:'file',bytes:text.encode('Carrier archive text')},
                {name:'tree.png',kind:'file',bytes:nested}
            ],PolyFlow.session.capture().root.image);
            await PolyImageLibrary.save('library-archive.png',archive,'image/png');
            const file=new File(['Named fixture'],'original.txt',{type:'text/plain'});
            ST3GGTransfers.publish('fixture.file',ST3GGTransfers.artifact({blob:file,name:'transfer-name.txt'}));await ST3GGSession.flush();`);
        await evaluate(`ST3GGImageAgent.configure({apiKey:'sk-or-storage-test'});document.getElementById('configuration-tab-btn').dispatchEvent(new CustomEvent('click',{detail:{loadModels:false}}));document.getElementById('local-data-panel').open=true;ST3GGLocalData.open();await ST3GGLocalData.refresh();`);
        await evaluate('window.historyCount=(await ST3GGLocalStore.list("history")).length;');
        await wait('document.getElementById("local-data-inventory").textContent.includes("Generation history ("+historyCount+")")');
        await check('document.getElementById("local-data-inventory").textContent.includes("Generation history ("+historyCount+")")', 'Local data shows projects, files and generation records');
        await check('document.getElementById("local-data-inventory").textContent.includes("Credential stored (hidden)") && !document.getElementById("local-data-inventory").textContent.includes("sk-or-storage-test")', 'Local data hides the fork’s remembered OpenRouter credential');
        await check(`const inventory=document.getElementById('local-data-inventory');
            const labels=[...inventory.querySelectorAll('summary')].map(row=>row.textContent);
            return ['notes.txt ·','library-landscape.png ·','original.txt ·','Unnamed file ·'].every(name=>labels.some(label=>label.startsWith(name))) &&
                !labels.some(label=>/^[a-f0-9]{12}…/.test(label));`, 'Inventory shows attachment and library names plus an unnamed fallback without storage IDs');
        await evaluate(`const summaries=[...document.querySelectorAll('#local-data-inventory summary')];
            const project=summaries.find(row=>row.textContent.includes(' · current · ')).parentElement;
            window.savedLayerRow=[...project.querySelectorAll('summary')].find(row=>row.textContent.startsWith('landscape.png ·'))?.parentElement;`);
        await check(`[...savedLayerRow.querySelectorAll('p')].some(note=>note.textContent.startsWith('Also named: ') && note.textContent.includes('library-landscape.png'))`, 'The saved layer filename takes precedence over the carrier library alias');
        await evaluate(`window.fixtureDownload=null;savedLayerRow.querySelector('button').click();`);
        await wait('!!window.fixtureDownload');
        await check(`const image=await window.fixtureDownload;
            return image.name==='landscape.png' && image.type==='image/png' && PolyCore.equal(new Uint8Array(await image.arrayBuffer()),PolyFlow.session.capture().root.image);`, 'The layer download uses its saved filename, image type, and exact bytes');
        await evaluate(`window.fixtureDownload=null;
            const row=[...document.querySelectorAll('#local-data-inventory summary')].find(row=>row.textContent.startsWith('original.txt ·'));
            row.parentElement.querySelector('button').click();`);
        await wait('!!window.fixtureDownload');
        await check(`const download=await window.fixtureDownload;return download.name==='original.txt' && (await download.text())==='Named fixture';`, 'Asset download uses the saved filename and preserves its bytes');
        await evaluate(`const summaries=[...document.querySelectorAll('#local-data-inventory summary')];
            const library=summaries.find(heading=>heading.textContent.startsWith('Carrier library (')).parentElement;
            library.open=true;
            window.archiveCarrier=[...library.querySelectorAll('summary')].find(heading=>heading.textContent.startsWith('library-archive.png ·')).parentElement;
            window.plainCarrier=[...library.querySelectorAll('summary')].find(heading=>heading.textContent.startsWith('library-landscape.png ·')).parentElement;
            archiveCarrier.open=true;plainCarrier.open=true;
            window.assetsBeforeBrowse=(await ST3GGLocalStore.list('assets')).length;`);
        await wait('archiveCarrier.querySelector(".work-archive")?.textContent.includes("tree.png")');
        await check(`archiveCarrier.textContent.includes('Archive contents · 2') && archiveCarrier.querySelector('.work-archive').textContent.includes('README.md') && !plainCarrier.textContent.includes('Archive contents')`, 'Carrier library lists the saved archive files and distinguishes ordinary images');
        await check('!!archiveCarrier.querySelector(".work-open-workspace") && !plainCarrier.querySelector(".work-open-workspace")', 'Only saved image archives offer Open workspace');
        await evaluate(`const members=archiveCarrier.querySelectorAll('.work-archive details');members[0].open=true;members[1].open=true;`);
        await wait('archiveCarrier.querySelector(".work-archive pre")?.textContent==="Carrier archive text" && !!archiveCarrier.querySelector(".work-archive .work-archive details")');
        await evaluate(`archiveCarrier.querySelector('.work-archive .work-archive details').open=true;`);
        await wait('[...archiveCarrier.querySelectorAll("pre")].some(pre=>pre.textContent==="Nested carrier text")');
        await check('!!archiveCarrier.querySelector(".work-archive img") && (await ST3GGLocalStore.list("assets")).length===assetsBeforeBrowse', 'Nested images and files preview without storing duplicate assets');
        await evaluate('archiveCarrier.open=false;plainCarrier.open=false;archiveCarrier.parentElement.open=false;');
        await check(`const dialog=document.getElementById('local-data-dialog'), trigger=document.getElementById('local-save-status');
            return dialog.matches(':modal') && dialog.contains(document.getElementById('local-data-inventory')) &&
                document.querySelectorAll('#local-data-inventory > details').length===4 &&
                !document.querySelector('#local-data-panel #local-data-inventory') && trigger.textContent==='Project Data' &&
                trigger.getAttribute('aria-expanded')==='true' && document.activeElement.textContent==='Close';`, 'Project Data opens a labeled modal with all four inventory sections and focuses Close');
        await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
        await call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
        await wait('document.getElementById("local-save-status").getAttribute("aria-expanded")==="false"');
        await check('!document.getElementById("local-data-dialog").open && document.activeElement.id==="local-save-status"', 'Escape closes Project Data and returns focus to the trigger');
        for (const width of [1440,390]) {
            await call('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
            await evaluate(`const trigger=document.getElementById('local-save-status');trigger.scrollIntoView({block:'center'});trigger.click();`);
            await check(`const dialog=document.getElementById('local-data-dialog'), trigger=document.getElementById('local-save-status');
                const panel=dialog.getBoundingClientRect(), button=trigger.getBoundingClientRect();
                const fits=panel.width>0 && panel.top>=button.bottom && panel.height>100 && panel.left>=0 && panel.right<=document.documentElement.clientWidth && panel.bottom<=innerHeight &&
                    (${width}<600 || Math.abs(panel.right-button.right)<2);
                if (!fits) throw Error(JSON.stringify({panel,button,clientWidth:document.documentElement.clientWidth,innerWidth,innerHeight}));
                return fits;`, `Project Data fits below its trigger at ${width}px`);
            if (process.env.LOCAL_DATA_SCREENSHOTS) {
                await fs.mkdir(process.env.LOCAL_DATA_SCREENSHOTS, { recursive: true });
                const shot=await call('Page.captureScreenshot',{format:'png'});
                await fs.writeFile(path.join(process.env.LOCAL_DATA_SCREENSHOTS, `local-data-${width}.png`), Buffer.from(shot.data,'base64'));
            }
            await call('Input.dispatchMouseEvent', { type: 'mousePressed', x: 4, y: 4, button: 'left', clickCount: 1 });
            await call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 4, y: 4, button: 'left', clickCount: 1 });
            await wait('document.getElementById("local-save-status").getAttribute("aria-expanded")==="false"');
        }
        await call('Emulation.clearDeviceMetricsOverride');
        await evaluate(`const bc=new BroadcastChannel('st3gg-local-data');bc.postMessage({project:ST3GGSession.active.id});setTimeout(()=>bc.close(),100);`);
        await wait('!ST3GGSession.canSave');
        await check('ST3GGSession.status.includes("another tab")', 'Cross-tab changes pause stale autosaving');
        await reload();
        await check('ST3GGSession.canSave', 'Reload reconciles another tab’s saved changes');
        await evaluate(`window.deletedId=ST3GGSession.active.id;await ST3GGSession.remove('projects',deletedId);document.getElementById('encode-text').value='Do not resurrect deleted project';ST3GGSession.changed();await ST3GGSession.flush();`);
        await check('!(await ST3GGLocalStore.get("projects",deletedId))', 'Deleting current project stops autosave from resurrecting it');
        await evaluate(`
            await ST3GGSession.configure({inputs:false,outputs:true});
            ST3GGTransfers.clear();
            const canvas = document.createElement('canvas');
            canvas.width = canvas.height = 8;
            const png = await new Promise(resolve => canvas.toBlob(resolve));
            await ST3GGInputPorts.loadInput('decode-image-input', new File([png], 'direct-upload.png', {type:'image/png'}));
            window.directUploadHash = await ST3GGLocalStore.hash(new Uint8Array(await png.arrayBuffer()));
            ST3GGWorkbench.open();
        `);
        await wait('!!document.querySelector("#work-picker .work-upload input")');
        await evaluate(`
            const picker = document.querySelector('#work-picker .work-upload input');
            const files = new DataTransfer();
            const file = new File(['Workbench attachment'], 'workbench-upload.txt', {type:'text/plain'});
            window.workbenchUploadHash = await ST3GGLocalStore.hash(new Uint8Array(await file.arrayBuffer()));
            files.items.add(file);
            picker.files = files.files;
            picker.dispatchEvent(new Event('change'));
        `);
        await wait('ST3GGTransfers.sources().some(({id}) => id === "upload:workbench-upload.txt")');
        await evaluate(`
            document.getElementById('work-picker').close();
            const canvas = document.createElement('canvas');
            canvas.width = canvas.height = 3;
            await ST3GGWorkflow.outputCanvas('specter.encoded', canvas, 'project-b.png', 'SPECTER');
            window.projectB = (await ST3GGSession.saveAs('Results only')).id;
        `);
        await check(`
            const project = await ST3GGLocalStore.get('projects', projectB);
            const saved = await ST3GGLocalStore.unpack(project.data);
            return saved.polyglot === null && saved.outputs.length === 1 && saved.outputs[0].id === 'specter.encoded' &&
                ST3GGTransfers.sources().length === 3;
        `, 'Result retention keeps generated artifacts without retaining either upload source');
        await check(`
            HTMLAnchorElement.prototype.click = function () {
                window.fixtureDownload = fetch(this.href).then(response => response.blob())
                    .then(blob => new File([blob], this.download, {type:blob.type}));
            };
            await ST3GGSession.exportProject(projectB);
            const file = await window.fixtureDownload;
            const zip = await PolyCore.readZip(new Uint8Array(await file.arrayBuffer()));
            const assets = zip.entries.filter(entry => entry.name.startsWith('assets/'));
            return assets.length === 1 && !assets.some(entry => ['assets/' + directUploadHash, 'assets/' + workbenchUploadHash].includes(entry.name));
        `, 'A results-only export contains the result and omits the uploaded bytes');
        await check(`
            const inputLimit = document.getElementById('processing-limit-zipFile');
            const expandedLimit = document.getElementById('processing-limit-zipExpanded');
            const savedLimits = [inputLimit.value, expandedLimit.value];
            const setLimit = (input, value) => {
                input.value = value;
                input.dispatchEvent(new Event('change'));
            };
            const count = (await ST3GGLocalStore.list('projects')).length;
            try {
                setLimit(inputLimit, 1);
                let read = false;
                const oversized = new File([new Uint8Array(1024 ** 2 + 1)], 'oversized.zip');
                oversized.arrayBuffer = async () => { read = true; return new ArrayBuffer(0); };
                const fileError = await ST3GGSession.importProject(oversized).catch(error => error.message);
                setLimit(inputLimit, 2);
                setLimit(expandedLimit, 1);
                const payload = new Uint8Array(600 * 1024);
                const zip = await PolyCore.writeZip([{name:'first',bytes:payload},{name:'second',bytes:payload}]);
                const zipError = await ST3GGSession.importProject(new File([zip], 'large.zip')).catch(error => error.message);
                return !read && fileError?.includes('This file exceeds') && zipError?.includes('Expanded ZIP data exceeds') &&
                    ST3GGSession.active.id === projectB && (await ST3GGLocalStore.list('projects')).length === count;
            } finally {
                setLimit(inputLimit, savedLimits[0]);
                setLimit(expandedLimit, savedLimits[1]);
            }
        `, 'Project ZIP import honors both processing limits and leaves the active project intact');
        await evaluate(`
            await ST3GGSession.configure({inputs:true,outputs:false});
            window.retainedInputs = ST3GGSession.capture().outputs.map(({id}) => id);
            state.decodedData = new TextEncoder().encode('Audio fixture payload');
            state.decodedFilename = 'audio-fixture.txt';
            const record = await ST3GGSession.saveAs('Inputs only');
            window.inputOnlyState = (await ST3GGLocalStore.unpack(record.data)).state;
            await ST3GGSession.configure({outputs:true});
            const run = PolyFlow.session.capture();
            run.root.prompt = 'Project A layer prompt';
            run.config.brief = 'Project A brief';
            run.root.entries.push({name:'project-a-only.txt',kind:'file',bytes:new Uint8Array([42])});
            const canvas = document.createElement('canvas');
            canvas.width = canvas.height = 5;
            run.root.image = new Uint8Array(await (await new Promise(resolve => canvas.toBlob(resolve))).arrayBuffer());
            const archive = await PolyCore.writeZip([{name:'analysis-a.txt',bytes:new Uint8Array([42])}], run.root.image);
            await ST3GGWorkflow.loadMedia('analyze', new File([archive], 'analysis-a.png', {type:'image/png'}));
            await state.analysisInspectionPromise;
            state.encodedResult = canvas;
            state.workflowResultKind = 'image';
            await ST3GGWorkflow.recordEncoded();
            displayExtractedData(new TextEncoder().encode('Project A decoded text'));
            await ST3GGWorkflow.restoreResults();
            await ST3GGWorkflow.outputCanvas('nested.encoded', canvas, 'a-nested.png', 'Nested image payloads');
            await ST3GGWorkflow.outputCanvas('specter.encoded', canvas, 'project-a.png', 'SPECTER');
            window.projectA = (await ST3GGSession.saveAs('With layers')).id;
            window.oldNestedPreview = document.querySelector('#workflow-result-nested-encoded img').src;
            const emptyProject = await ST3GGLocalStore.get('projects', projectB);
            const legacy = await ST3GGLocalStore.unpack(emptyProject.data);
            legacy.fields['processing-limit-zipFile'] = '32';
            const packed = await ST3GGLocalStore.pack(legacy);
            await ST3GGLocalStore.save({...emptyProject,data:packed.data}, packed.assets, emptyProject.revision);
            const limit = document.getElementById('processing-limit-zipFile');
            window.originalZipLimit = limit.value;
            limit.value = '2';
            limit.dispatchEvent(new Event('change'));
            document.getElementById('local-save-status').click();
        `);
        await check('retainedInputs.length===2 && retainedInputs.includes("input:decode-image-input") && retainedInputs.includes("upload:workbench-upload.txt")', 'Input retention keeps uploads independently of results');
        await check('!Object.hasOwn(inputOnlyState,"decodedData") && !Object.hasOwn(inputOnlyState,"decodedFilename")', 'Saving inputs with result retention off excludes audio decode output');
        await wait('[...document.querySelectorAll("#local-data-inventory summary")].some(row => row.textContent.startsWith("Results only ·"))');
        await evaluate(`
            const row = [...document.querySelectorAll('#local-data-inventory summary')].find(row => row.textContent.startsWith('Results only ·'));
            row.click();
            row.parentElement.querySelector('button').click();
        `);
        await wait('ST3GGSession.active.id === projectB && !document.getElementById("local-data-dialog").open');
        await check('state.godmodeActive && !state.matryoshkaMode && !state.polyglotMode && !textLabUnlocked', 'A results-only project reveals only the tool with a saved result');
        await check(`
            return document.getElementById('inspection-results').hidden &&
                document.getElementById('inspection-export').disabled &&
                !document.getElementById('inspection-archive').children.length &&
                !document.getElementById('metadata-tree').children.length &&
                !state.analysisInspection && (() => {
                    try { ST3GGAnalysis.report(); return false; } catch { return true; }
                })();
        `, 'A project without an Analyze file clears the previous inspection and export');
        await check(`
            return document.getElementById('processing-limit-zipFile').value === '2' &&
                ST3GGProcessingLimits.get().zip.fileBytes === 2 * 1024 ** 2 &&
                !Object.hasOwn(ST3GGSession.capture().fields, 'processing-limit-zipFile');
        `, 'Saved project fields cannot override browser-wide processing-limit controls');
        await check(`
            const run = PolyFlow.session.capture();
            return run.root.prompt !== 'Project A layer prompt' && !run.config.brief && !run.root.image &&
                !run.root.entries.some(entry => entry.name === 'project-a-only.txt');
        `, 'Opening a project without saved layers resets the workspace');
        await check(`
            return ['encode-result','decode-result','quick-decode-result'].every(id => document.getElementById(id).classList.contains('hidden')) &&
                !document.getElementById('encode-result-preview').hasAttribute('src') &&
                !document.getElementById('decode-result-content').textContent && !document.getElementById('quick-decode-content').textContent;
        `, 'Opening a project without standard Encode or Decode results clears the previous output panels');
        await check(`
            const card = document.getElementById('workflow-result-specter-encoded');
            const previewRevoked = await fetch(oldNestedPreview).then(() => false, () => true);
            card.querySelector('button').click();
            const downloaded = await window.fixtureDownload;
            return previewRevoked && !document.getElementById('workflow-result-nested-encoded') &&
                card.querySelector('h2').textContent === 'project-b.png' && downloaded.name === 'project-b.png';
        `, 'Project restore removes missing result cards and restores the selected project’s downloads');
        await evaluate('await ST3GGSession.openProject(projectA);');
        await check('PolyFlow.session.capture().root.prompt==="Project A layer prompt" && document.querySelector("#workflow-result-nested-encoded h2").textContent==="a-nested.png"', 'Reopening the previous project restores its saved layers and results');
        await check(`
            return ['encode-result','decode-result','quick-decode-result'].every(id => !document.getElementById(id).classList.contains('hidden')) &&
                document.getElementById('encode-result-preview').src.startsWith('blob:') &&
                document.getElementById('decode-result-content').textContent === 'Project A decoded text';
        `, 'Opening a saved project rebuilds its standard result panels from its artifacts');
        await check(`
            return !document.getElementById('inspection-results').hidden &&
                document.getElementById('inspection-archive').textContent.includes('Image + ZIP detected') &&
                JSON.parse(ST3GGAnalysis.report()).name === 'analysis-a.png';
        `, 'Reopening a project rebuilds the inspection from its saved Analyze file');
        await evaluate(`
            const delayed = new File([], 'delayed.png', {type:'image/png'});
            const buffer = await state.analyzeFile.arrayBuffer();
            delayed.arrayBuffer = () => new Promise(resolve => { window.finishOldInspection = () => resolve(buffer); });
            window.oldInspection = ST3GGAnalysis.inspect(delayed);
            await ST3GGSession.openProject(projectB);
            finishOldInspection();
            await oldInspection;
        `);
        await check('document.getElementById("inspection-results").hidden && !state.analysisInspection', 'A pending inspection cannot reappear after opening another project');
        await evaluate(`
            const limit = document.getElementById('processing-limit-zipFile');
            limit.value = originalZipLimit;
            limit.dispatchEvent(new Event('change'));
            await ST3GGSession.openProject(projectA);
            activatePolyglot({navigate:true,announce:false});
            PolyFlow.showTools(PolyFlow.session.capture().root);
            window.openLayerDecode = () => {
                const summary = [...document.querySelectorAll('.nw-inspector summary')]
                    .find(item => item.textContent === 'Decode / extract existing payload');
                if (!summary.parentElement.open) summary.click();
            };
            openLayerDecode();
            window.realSmartScan = smartScan;
            smartScan = async () => [{
                name:'Fixture header', channels:'RGB', bits:1, status:'STEG_DETECTED', hasHeader:true,
                autoExtracted:{bytes:new Uint8Array([0,255,42])}
            }];
            [...document.querySelectorAll('.nw-inspector button')]
                .find(button => button.textContent === 'Scan this image for payloads').click();
        `);
        await wait('!!document.querySelector(".nw-scan-download") && !document.querySelector(".nw-working")');
        await check(`
            smartScan = realSmartScan;
            document.querySelector('.nw-scan-download').click();
            const download = await window.fixtureDownload;
            return [...new Uint8Array(await download.arrayBuffer())].join(',') === '0,255,42';
        `, 'A live layer scan downloads the exact recovered bytes');
        await evaluate(`
            const root = PolyFlow.session.capture().root;
            root.detection = [{hasHeader:true,autoExtracted:{downloadUrl:'blob:legacy',text:'Old preview'}}];
            const saved = await ST3GGSession.saveAs('Layer scan fixture');
            await ST3GGSession.openProject(saved.id);
            openLayerDecode();
        `);
        await check('!document.querySelector(".nw-detection") && !Object.hasOwn(PolyFlow.session.capture().root,"detection")', 'Opening a saved layer clears transient scans and legacy blob links');
        await evaluate(`
            await ST3GGSession.configure({enabled:true,inputs:true,outputs:true,rememberPasswords:false});
            for (const key of ['payload','matryoshkaPayload','godmodePayload']) {
                state[key+'File']=null;
                state[key+'FileName']='';
            }
            const empty=await ST3GGSession.saveAs('Without payloads');
            await ST3GGSession.configure({rememberPasswords:true});
            document.getElementById('f5-password').value='Only for this project';
            state.matryoshkaMode=state.godmodeActive=true;
            document.getElementById('textlab-cover').value='Saved cover draft';
            for (const panel of ['encode','matryoshka','godmode']) {
                await ST3GGInputPorts.loadInput(panel+'-file-input',new File(['abc'],panel+'.bin'));
            }
            await ST3GGSession.saveAs('With payloads');
            await ST3GGSession.openProject(empty.id);
        `);
        await check('!document.getElementById("f5-password").value','An omitted password clears the previous project secret');
        await check('["encode","matryoshka","godmode"].every(panel=>!document.getElementById(panel+"-file-info").textContent)','Opening an empty project clears all payload labels');
        await reload();
        await check('ST3GGSession.active.name==="Without payloads"','Explicitly opened project survives reload without an edit');
        await check(`
            const record=(await ST3GGLocalStore.list('projects')).find(p=>p.name==='With payloads');
            await ST3GGSession.openProject(record.id);
            return ['encode','matryoshka','godmode'].every(panel=>
                document.getElementById(panel+'-file-info').textContent===panel+'.bin ('+formatSize(3)+')');
        `, 'Opening a populated project restores all three filenames and sizes');
        await evaluate(`
            document.getElementById('godmode-tab-btn').click();
            await ST3GGSession.flush();
        `);
        await reload();
        await check(`state.godmodeActive && state.matryoshkaMode && textLabUnlocked && state.polyglotMode &&
            ['godmode','matryoshka','textlab','polyglot'].every(id=>getComputedStyle(document.getElementById(id+'-tab-btn')).display!=='none') &&
            document.getElementById('godmode-panel').classList.contains('active') &&
            document.getElementById('godmode-file-info').textContent.includes('godmode.bin')`,
            'Saved work reveals all four tools and restores the active SPECTER panel');
        await check(`
            const original=HTMLCanvasElement.prototype.toBlob;
            state.carrierCanvas=document.createElement('canvas');
            let edited=false;
            HTMLCanvasElement.prototype.toBlob=function(...args){
                if(!edited){
                    edited=true;
                    document.getElementById('encode-text').value='Changed during save';
                    ST3GGSession.changed();
                }
                return original.apply(this,args);
            };
            try { await ST3GGSession.saveAs('During save'); }
            finally { HTMLCanvasElement.prototype.toBlob=original; }
            await ST3GGSession.flush();
            const saved=await ST3GGLocalStore.unpack(ST3GGSession.active.data);
            return edited && saved.fields['encode-text']==='Changed during save';
        `, 'Save As keeps newer edits queued for autosave');
        await check(`
            const image=new Uint8Array(await (await fetch('assets/polyglot/previews/tree.png')).arrayBuffer());
            const nested=await PolyCore.writeZip([{name:'note.txt',kind:'file',bytes:new Uint8Array([1])}],image);
            const source=await PolyCore.writeZip([{name:'inner.png',kind:'file',bytes:nested}],image);
            const root=await PolyCore.open(source,'outer.png',PolyWorkspace.canvasOf);
            PolyFlow.session.restore({...PolyFlow.session.capture(),root,selected:root.id,activeFile:null,drafts:[],view:'plan',lastOutput:null});
            await ST3GGSession.configure({outputs:false});
            return PolyCore.equal(ST3GGSession.capture().polyglot.root.original,source);
        `, 'Input-only retention preserves an imported Image + ZIP archive');
        await check(`
            const inner=PolyFlow.session.capture().root.entries[0].child;
            inner.entries[0].bytes=new Uint8Array([42]);
            PolyCore.dirty(inner);
            await PolyFlow.workflow.build();
            const record=await ST3GGSession.saveAs('Inputs only nested');
            const saved=(await ST3GGLocalStore.unpack(record.data)).polyglot;
            const entry=saved.root.entries[0];
            const live=PolyFlow.session.capture();
            if(!live.lastOutput || !live.root.original || saved.lastOutput || saved.root.original ||
               entry.bytes || entry.raw?.packed?.length || entry.child.original) return false;
            const rebuilt=await PolyCore.build(saved.root,PolyWorkspace.adapter);
            const reopened=await PolyCore.open(rebuilt,'outer.png',PolyWorkspace.canvasOf);
            return reopened.entries[0].child.entries[0].bytes[0]===42;
        `, 'Input-only retention excludes generated nested archives and preserves rebuildable edits');
        await evaluate(`
            const run=PolyFlow.session.capture(), root=run.root;
            const inner=root.entries[0];
            inner.name=inner.child.name='docs/inner.png';
            const file=name=>({name,kind:'file',bytes:new TextEncoder().encode('original')});
            root.entries.push({name:'docs/',kind:'folder',bytes:new Uint8Array()},
                file('docs/note.txt'),file('document.txt'),file('blocked/note.txt'));
            PolyFlow.session.restore({...run,view:'',selected:root.id,activeFile:null});
            window.archiveRow=name=>[...document.querySelectorAll('.nw-inspector .nw-file-row')]
                .find(row=>row.querySelector('.nw-file-name').textContent===name);
            window.archiveAction=(name,label)=>[...archiveRow(name).querySelectorAll('button')]
                .find(button=>button.textContent===label).onclick();
            window.archiveNames=()=>PolyFlow.session.capture().root.entries.map(e=>e.name);
            archiveRow('docs/note.txt').querySelector('.nw-file-name').click();
            document.querySelector('.nw-editor [aria-label="Close editor"]').click();
        `);
        await check(`
            const click=HTMLInputElement.prototype.click;
            HTMLInputElement.prototype.click=function(){
                Object.defineProperty(this,'files',{value:[new File(['replacement'],'new.txt')]});
                this.onchange();
            };
            try { await archiveAction('docs/note.txt','Replace file…'); }
            finally { HTMLInputElement.prototype.click=click; }
            archiveRow('docs/note.txt').querySelector('.nw-file-name').click();
            const area=document.querySelector('.nw-file-text');
            area.value+=' edited';
            area.dispatchEvent(new Event('input'));
            const root=PolyFlow.session.capture().root;
            [...document.querySelectorAll('.nw-editor button')].find(b=>b.textContent==='Save to '+root.name+' ZIP').click();
            document.querySelector('.nw-editor [aria-label="Close editor"]').click();
            return new TextDecoder().decode(root.entries.find(e=>e.name==='docs/note.txt').bytes)==='replacement edited';
        `, 'Editing a replacement uses the new bytes even after opening the original');
        await check(`
            const before=archiveNames(), prompt=window.prompt;
            window.prompt=()=> 'blocked';
            try { await archiveAction('docs/','Rename / move'); }
            finally { window.prompt=prompt; }
            return JSON.stringify(before)===JSON.stringify(archiveNames()) &&
                PolyFlow.session.capture().root.entries[0].child.name==='docs/inner.png';
        `, 'A descendant collision rejects the entire folder move');
        await check(`
            const prompt=window.prompt;
            window.prompt=()=> 'doc';
            try { await archiveAction('docs/','Rename / move'); }
            finally { window.prompt=prompt; }
            const run=PolyFlow.session.capture();
            return archiveNames().includes('doc/') && archiveNames().includes('doc/note.txt') &&
                run.root.entries[0].child.name==='doc/inner.png' &&
                run.drafts.some(([entry,draft])=>entry.name==='doc/note.txt' && draft.name===entry.name);
        `, 'Folder rename moves descendants, nested layers and editor drafts together');
        await check(`
            const confirm=window.confirm;
            window.confirm=()=>true;
            try { await archiveAction('doc/','Remove'); }
            finally { window.confirm=confirm; }
            return archiveNames().join(',')==='document.txt,blocked/note.txt';
        `, 'Removing a renamed folder preserves unrelated files with a shared prefix');
        await evaluate(`await ST3GGSession.clearAll();document.getElementById('encode-text').value='After clear';ST3GGSession.changed();await ST3GGSession.flush();`);
        await check('(await ST3GGLocalStore.list("projects")).length===0 && (await ST3GGLocalStore.list("assets")).length===0 && (await ST3GGLocalStore.list("history")).length===0', 'Clear all removes projects, history and unreferenced assets');
        await check(`
            await ST3GGSession.configure({enabled:true});
            document.getElementById('encode-text').value='After re-enabling';
            ST3GGSession.changed();
            await ST3GGSession.flush();
            const [project]=await ST3GGLocalStore.list('projects');
            return project && (await ST3GGLocalStore.unpack(project.data)).fields['encode-text']==='After re-enabling';
        `, 'Autosave can be re-enabled after clearing data without reloading the tab');
        await evaluate('await ST3GGSession.clearAll();');
        await reload();
        await check('!ST3GGSession.settings.enabled && document.getElementById("encode-text").value!=="After clear"', 'Clear all remains cleared after reload');
        await check('JSON.parse(localStorage.getItem("st3gg_openrouter_browser")).key === "" && !ST3GGImageAgent.settings().apiKey', 'Clear all keeps the disconnect revision without retaining the key');
        await evaluate("await PolyImageLibrary.save('explicit.png', new Uint8Array([0, 255, 1]), 'image/png');");
        await check('(await PolyImageLibrary.list()).some(item=>item.name==="explicit.png" && item.bytes[1]===255)', 'Explicit carrier saves still work with autosave turned off');
        await evaluate('await PolyImageLibrary.clear();');
        await check('(await ST3GGLocalStore.list("assets")).length===0', 'Clearing the library deletes the last reference to the saved asset');
        await evaluate(`const image=new Uint8Array(await (await fetch('assets/polyglot/previews/tree.png')).arrayBuffer());
            const nested=await PolyCore.writeZip([{name:'nested.txt',kind:'file',bytes:new TextEncoder().encode('Saved carrier nested file')}],image);
            window.savedWorkspaceBytes=await PolyCore.writeZip([{name:'inner.png',kind:'file',bytes:nested}],image);
            await PolyImageLibrary.save('saved-workspace.png',savedWorkspaceBytes,'image/png');
            document.getElementById('local-save-status').click();
            window.expandSavedWorkspace=()=>{
                const row=[...document.querySelectorAll('#local-data-inventory summary')].find(heading=>heading.textContent.startsWith('saved-workspace.png ·')).parentElement;
                row.parentElement.open=true;row.open=true;
            };`);
        await wait('[...document.querySelectorAll("#local-data-inventory summary")].some(heading=>heading.textContent.startsWith("saved-workspace.png ·"))');
        await evaluate('expandSavedWorkspace()');
        await wait('!!document.querySelector("#local-data-inventory .work-open-workspace")');
        await evaluate('document.querySelector("#local-data-inventory .work-open-workspace").click();');
        await wait('!document.getElementById("local-data-dialog").open && document.getElementById("polyglot-panel").classList.contains("active")');
        await check(`const root=PolyFlow.session.capture().root;
            return root.name==='saved-workspace.png' && PolyCore.equal(root.original,savedWorkspaceBytes) &&
                new TextDecoder().decode(root.entries.find(entry=>entry.name==='inner.png').child.entries[0].bytes)==='Saved carrier nested file';`, 'Open workspace from Project Data imports the exact saved carrier and nested files');
        await evaluate(`await PolyFlow.workflow.entry(ST3GGTransfers.artifact({text:'Keep this edit',name:'unsaved.txt'}));
            window.savedWorkspaceRoot=PolyFlow.session.capture().root;
            document.getElementById('local-save-status').click();`);
        await wait('[...document.querySelectorAll("#local-data-inventory summary")].some(heading=>heading.textContent.startsWith("saved-workspace.png ·"))');
        await evaluate('expandSavedWorkspace()');
        await wait('!!document.querySelector("#local-data-inventory .work-open-workspace")');
        await evaluate('document.querySelector("#local-data-inventory .work-open-workspace").click();');
        await wait('document.getElementById("work-picker").open && document.getElementById("work-picker-body").textContent.includes("Replace the current Image + ZIP workspace")');
        await evaluate('[...document.querySelectorAll("#work-picker-body button")].find(button=>button.textContent==="Cancel").click();');
        await check('document.getElementById("local-data-dialog").open && !document.getElementById("work-picker").open && PolyFlow.session.capture().root===savedWorkspaceRoot && savedWorkspaceRoot.entries.some(entry=>entry.name==="unsaved.txt") && document.activeElement.matches("#local-data-inventory .work-open-workspace")', 'Cancelling replacement keeps Project Data open and preserves pending workspace edits');
        await evaluate('document.querySelector("#local-data-inventory .work-open-workspace").click();');
        await wait('document.getElementById("work-picker").open');
        await evaluate('[...document.querySelectorAll("#work-picker-body button")].find(button=>button.textContent==="Replace input").click();');
        await wait('!document.getElementById("work-picker").open && !document.getElementById("local-data-dialog").open && PolyFlow.session.capture().root!==savedWorkspaceRoot');
        await check('document.getElementById("polyglot-panel").classList.contains("active") && !PolyFlow.session.capture().root.entries.some(entry=>entry.name==="unsaved.txt")', 'Confirming replacement closes both dialogs and opens the saved workspace');
        const deniedHook=await call('Page.addScriptToEvaluateOnNewDocument',{source:`Object.defineProperty(window,'indexedDB',{value:{open(){throw new DOMException('Storage denied','SecurityError')}}});`});
        await reload();
        await check('!ST3GGSession.canSave && ST3GGSession.status.includes("unavailable")', 'Unavailable browser storage is visible and never reported as saved');
        assert.deepEqual(errors, [], 'No uncaught browser errors'); assert.deepEqual(remote, [], 'Persistence never contacted a remote service');
        console.log(`PASS ${checks} browser checks; no remote requests or uncaught errors`);
        if(process.env.LOCAL_DATA_REGRESSION){
            // Give each browser suite empty site data in this temporary profile.
            await call('Page.removeScriptToEvaluateOnNewDocument',{identifier:deniedHook.identifier});
            for (const test of ['workflow-browser.cjs','analysis-browser.cjs','feedback-browser.cjs','navigation-browser.cjs']) {
                regression = false;
                await call('Page.navigate',{url:'about:blank'});
                await call('Storage.clearDataForOrigin',{origin:new URL(url).origin,storageTypes:'all'});
                regression = true;
                await new Promise((resolve, reject) => {
                    const child = spawn(process.execPath,[path.join(__dirname,test)],{cwd:root,stdio:'inherit',windowsHide:true});
                    child.on('error',reject);
                    child.on('exit',code=>code===0?resolve():reject(Error(test+' failed: '+code)));
                });
            }
        }
    } finally { socket?.close(); browser.kill(); server.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
