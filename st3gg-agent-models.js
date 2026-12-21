/* Searchable model pickers shared by Configuration and Agent. */
(() => {
    'use strict';
    const panel = document.getElementById('configuration-panel');
    if (!panel) return;
    const select = document.getElementById('aiagent-model');
    const usageKey = 'st3gg_agent_model_usage', selectedKey = 'st3gg_agent_selected_model';
    const savedUsage = readPreference(usageKey, true);
    const usage = Object.assign(Object.create(null), savedUsage && typeof savedUsage === 'object' &&
        !Array.isArray(savedUsage) ? savedUsage : {});
    const recommended = [...select.options].filter(option => option.value !== 'custom').map(option => ({
        id: option.value, name: option.textContent.replace(/ \([^)]*\)$/, '')
    }));
    const recommendedOrder = new Map(recommended.map((model, index) => [model.id, index]));
    const analysisInput = document.getElementById('aiagent-custom-model');
    const savedAnalysis = readPreference(selectedKey, true);
    analysisInput.value = typeof savedAnalysis === 'string' && savedAnalysis
        ? savedAnalysis : select.value === 'custom' ? analysisInput.value : select.value;
    select.value = 'custom';
    select.hidden = true;
    document.getElementById('aiagent-custom-hint').hidden = true;
    analysisInput.style.display = 'block';
    analysisInput.style.marginTop = '0';
    analysisInput.style.fontSize = '';
    analysisInput.placeholder = 'Search models by name or provider, or enter a model ID';

    function readPreference(key, json = false) {
        try {
            const value = localStorage.getItem(key);
            return json ? JSON.parse(value) : value;
        } catch { return null; }
    }

    function savePreference(key, value, json = false) {
        try { localStorage.setItem(key, json ? JSON.stringify(value) : value); }
        catch { /* The picker remains usable when storage is disabled. */ }
    }

    function node(tag, text, className) {
        const element = document.createElement(tag);
        if (text != null) element.textContent = text;
        if (className) element.className = className;
        return element;
    }

    function frequency(id) {
        const count = Number(usage[id]?.count);
        return Number.isFinite(count) && count > 0 ? count : 0;
    }

    function analysisSections(models, fetched) {
        return [
            { title: 'Recommended', models: models.filter(model => recommendedOrder.has(model.id))
                .sort((a, b) => recommendedOrder.get(a.id) - recommendedOrder.get(b.id)) },
            { title: 'Frequently used', models: models.filter(model => !recommendedOrder.has(model.id) && frequency(model.id))
                .sort((a, b) => frequency(b.id) - frequency(a.id) || a.name.localeCompare(b.name)) },
            { title: fetched ? 'Available models' : 'Saved choices',
                models: models.filter(model => !recommendedOrder.has(model.id) && !frequency(model.id))
                    .sort((a, b) => a.name.localeCompare(b.name)) }
        ];
    }

    function mountPicker(input, kind, preference, listId = input.id + '-options', { onChoose, defaultLabel } = {}) {
        const isAnalysis = kind === 'analysis';
        const label = input.parentElement.querySelector('label');
        label.htmlFor = input.id;
        const heading = node('div', null, 'agent-model-heading');
        const wrap = node('div', null, 'agent-model-picker');
        const row = node('div', null, 'agent-model-input-row');
        const refresh = node('button', '↻', 'agent-model-refresh');
        const status = node('span', null, 'agent-model-count');
        const price = node('div', null, 'agent-model-selected-price');
        const summaries = [...document.querySelectorAll(`[data-model-summary-for="${input.id}"]`)].map(summary => ({
            name: summary.querySelector('[data-model-name]'),
            price: summary.querySelector('[data-model-price]')
        }));
        const popup = node('div', null, 'agent-model-popup');
        const matchStatus = node('div', null, 'agent-model-status');
        const list = node('div', null, 'agent-model-options');

        label.replaceWith(heading);
        heading.append(label, status);
        input.replaceWith(wrap);
        wrap.append(row, price, popup);
        row.append(input, refresh);
        popup.append(matchStatus, list);

        refresh.id = input.id + '-refresh';
        refresh.type = 'button';
        refresh.title = 'Refresh available models';
        refresh.setAttribute('aria-label', 'Refresh ' + label.textContent.trim().toLowerCase() + 's');
        status.id = input.id + '-count';
        status.setAttribute('role', 'status');
        price.id = input.id + '-price';
        list.id = listId;
        list.setAttribute('role', 'listbox');
        list.setAttribute('aria-label', label.textContent.trim() + 's');
        popup.hidden = true;
        input.autocomplete = 'off';
        input.setAttribute('role', 'combobox');
        input.setAttribute('aria-autocomplete', 'list');
        input.setAttribute('aria-controls', list.id);
        input.setAttribute('aria-describedby', status.id + ' ' + price.id);
        input.setAttribute('aria-expanded', 'false');
        if (!isAnalysis && preference) input.value = readPreference(preference) ?? input.value;

        let catalog = new Map(), lastFetch = 0, loading = false, problem = '';
        let searching = false, recommendedOpen = true, shown = 40, matchCount = 0, active = -1;
        let selectedValue = input.value;

        function updateDetails() {
            const count = catalog.size;
            const countText = count + (count === 1 ? ' model available' : ' models available');
            status.textContent = loading ? 'Fetching available models…'
                : problem ? (lastFetch ? countText + ' · ' : '') + problem
                : lastFetch ? countText : '';
            const id = isAnalysis ? agentAnalysisModel() : input.value.trim();
            price.hidden = !id || (!lastFetch && !problem);
            price.textContent = id ? ST3GGModelPricing.describe(catalog.get(id), kind) : '';
            for (const { name, price: summaryPrice } of summaries) {
                name.textContent = id || 'Choose in Configuration';
                summaryPrice.hidden = price.hidden;
                summaryPrice.textContent = price.hidden ? '' : ` · ${price.textContent}`;
            }
        }

        function close() {
            popup.hidden = true;
            input.setAttribute('aria-expanded', 'false');
            input.removeAttribute('aria-activedescendant');
            active = -1;
            if (onChoose && input.value !== selectedValue) {
                input.value = selectedValue;
                updateDetails();
            }
        }

        function choose(id) {
            input.value = id;
            if (onChoose) {
                selectedValue = id;
                onChoose(id);
                updateDetails();
            } else input.dispatchEvent(new Event('change', { bubbles: true }));
            input.focus({ preventScroll: true });
            close();
        }

        function visibleOptions() {
            return [...list.querySelectorAll('[role=option]')].filter(option => option.closest('details')?.open !== false);
        }

        function highlight(options, index) {
            active = index;
            options.forEach((option, i) => option.setAttribute('aria-selected', String(i === active)));
            if (options[active]) input.setAttribute('aria-activedescendant', options[active].id);
            else input.removeAttribute('aria-activedescendant');
        }

        function draw(preserve = false) {
            if (popup.hidden) return;
            const scrollTop = popup.scrollTop, previousActive = active;
            const query = searching ? input.value.trim().toLowerCase() : '';
            const terms = query.split(/\s+/).filter(Boolean);
            const models = lastFetch ? [...catalog.values()] : isAnalysis ?
                [...new Map([...Object.keys(usage).filter(frequency).map(id => [id, { id, name: id }]),
                    ...recommended.map(model => [model.id, model])]).values()] : [];
            const filtered = models.filter(model =>
                terms.every(term => (model.id + ' ' + model.name).toLowerCase().includes(term)));
            if (defaultLabel && !query) filtered.unshift({ id: '', name: defaultLabel });
            const sections = isAnalysis ? analysisSections(filtered, !!lastFetch) : [{ models: filtered }];
            matchCount = filtered.length;
            list.replaceChildren();
            highlight([], -1);

            let rendered = 0;
            for (const section of sections) {
                const visible = section.models.slice(0, Math.max(0, shown - rendered));
                if (!visible.length) continue;
                let host = list;
                if (section.title === 'Recommended') {
                    const submenu = node('details', null, 'agent-model-recommended');
                    submenu.open = !!query || recommendedOpen;
                    submenu.append(node('summary', section.title, 'agent-model-group'));
                    submenu.ontoggle = () => { if (submenu.isConnected && !query) recommendedOpen = submenu.open; };
                    host = node('div');
                    host.setAttribute('role', 'group');
                    host.setAttribute('aria-label', section.title);
                    submenu.append(host);
                    list.append(submenu);
                } else if (section.title) {
                    const heading = node('div', section.title, 'agent-model-group');
                    heading.setAttribute('role', 'presentation');
                    list.append(heading);
                }
                for (const model of visible) {
                    const option = node('button', null, 'agent-model-option');
                    option.type = 'button';
                    option.id = list.id + '-option-' + rendered++;
                    option.dataset.modelId = model.id;
                    option.tabIndex = -1;
                    option.setAttribute('role', 'option');
                    option.setAttribute('aria-selected', 'false');
                    option.append(node('span', model.name, 'agent-model-name'));
                    if (model.id) option.append(node('small', model.id), node('span', ST3GGModelPricing.describe(model, kind), 'agent-model-price'));
                    option.onmousedown = event => event.preventDefault();
                    option.onclick = () => choose(model.id);
                    host.append(option);
                }
            }

            if (query && (!onChoose || query.includes('/')) && !models.some(model => model.id.toLowerCase() === query)) {
                const custom = node('button', 'Use model ID: ' + input.value.trim(), 'agent-model-custom');
                custom.type = 'button';
                custom.onmousedown = event => event.preventDefault();
                custom.onclick = () => choose(input.value.trim());
                list.append(custom);
            }
            matchStatus.textContent = query ? matchCount + (matchCount === 1 ? ' model matches' : ' models match')
                : !matchCount && loading ? 'Fetching available models…'
                : !matchCount ? 'Enter a model ID or use Refresh to load available models.' : '';
            matchStatus.hidden = !matchStatus.textContent;
            if (preserve) {
                popup.scrollTop = scrollTop;
                highlight(visibleOptions(), previousActive);
            }
        }

        function open() {
            const wasClosed = popup.hidden;
            popup.hidden = false;
            input.setAttribute('aria-expanded', 'true');
            draw();
            if (onChoose && wasClosed) popup.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        }

        async function load(force = false) {
            if (loading || (!force && lastFetch && Date.now() - lastFetch < 300000)) return;
            loading = true;
            problem = '';
            refresh.disabled = true;
            updateDetails();
            draw();
            try {
                const models = await ST3GGImageAgent.models(AbortSignal.timeout(15000), kind);
                catalog = new Map(models.map(model => [model.id, { ...model, name: model.name || model.id }]));
                lastFetch = Date.now();
            } catch {
                problem = 'Could not refresh models. Enter a model ID or use Refresh to retry.';
            } finally {
                loading = false;
                refresh.disabled = false;
                updateDetails();
                draw();
                if (onChoose && !popup.hidden) popup.scrollIntoView({ block: 'nearest', inline: 'nearest' });
            }
        }

        input.addEventListener('focus', () => { searching = false; shown = 40; open(); void load(); });
        input.addEventListener('input', event => {
            if (onChoose) event.stopPropagation();
            if (!isAnalysis && preference) savePreference(preference, input.value);
            searching = true;
            shown = 40;
            updateDetails();
            open();
        });
        input.addEventListener('change', () => {
            if (!preference) return;
            if (isAnalysis) select.value = 'custom';
            savePreference(preference, input.value.trim(), isAnalysis);
            updateDetails();
        });
        input.addEventListener('keydown', event => {
            if (event.key === 'Escape' && !popup.hidden) {
                event.preventDefault();
                close();
            } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                if (popup.hidden) open();
                let options = visibleOptions();
                if (event.key === 'ArrowDown' && active >= options.length - 1 && shown < matchCount) {
                    shown += 40;
                    draw(true);
                    options = visibleOptions();
                }
                if (!options.length) return;
                const index = event.key === 'ArrowDown' ? Math.min(active + 1, options.length - 1) : Math.max(active - 1, 0);
                highlight(options, index);
                options[index].scrollIntoView({ block: 'nearest' });
            } else if (event.key === 'Enter' && !popup.hidden) {
                event.preventDefault();
                const options = visibleOptions(), id = input.value.trim();
                if (options[active]) choose(options[active].dataset.modelId);
                else if (searching && id && !id.includes('/') && options.length) choose(options[0].dataset.modelId);
                else if (id && (!onChoose || id.includes('/'))) choose(id);
                else close();
            }
        });
        refresh.onclick = () => {
            searching = false;
            shown = 40;
            open();
            void load(true);
            input.focus({ preventScroll: true });
        };
        popup.addEventListener('scroll', () => {
            if (!popup.hidden && popup.scrollHeight - popup.scrollTop - popup.clientHeight < 70 && shown < matchCount) {
                shown += 40;
                draw(true);
            }
        });
        document.addEventListener('pointerdown', event => { if (!wrap.contains(event.target)) close(); });
        wrap.addEventListener('focusout', event => { if (!wrap.contains(event.relatedTarget)) close(); });
        updateDetails();
        return { load, close, draw, updateDetails, syncValue(value) {
            selectedValue = value;
            input.value = value;
            close();
            updateDetails();
        } };
    }

    const imageInput = document.getElementById('aiagent-image-model');
    const analysis = mountPicker(analysisInput, 'analysis', selectedKey, 'aiagent-model-options');
    const image = mountPicker(imageInput, 'image', 'st3gg_image_model');
    const planning = mountPicker(document.getElementById('planning-model'), 'planning', 'st3gg_planning_model');
    const agentPanel = document.getElementById('aiagent-panel');
    const agentBar = document.getElementById('agent-model-bar-controls');
    const shared = [[analysisInput, analysis], [imageInput, image]].map(([input, picker]) => {
        const group = input.closest('.form-group');
        const home = document.createComment('Configuration model picker');
        group.before(home);
        return { group, home, picker };
    });
    const pickers = [analysis, image, planning];
    let inAgent = false;
    function updatePlacement() {
        const agentActive = agentPanel.classList.contains('active');
        const configurationActive = panel.classList.contains('active');
        if (inAgent !== agentActive) {
            inAgent = agentActive;
            for (const { group, home, picker } of shared) {
                picker.close();
                if (inAgent) agentBar.append(group);
                else home.after(group);
            }
        }
        for (const picker of pickers) picker.updateDetails();
        if (!configurationActive) planning.close();
        if (!configurationActive && !agentActive) for (const { picker } of shared) picker.close();
    }
    document.getElementById('configuration-tab-btn').addEventListener('click', event => {
        if (event.detail?.loadModels === false) return;
        for (const picker of pickers) void picker.load();
    });
    document.getElementById('aiagent-tab-btn').addEventListener('click', event => {
        if (!event.isTrusted && event.detail?.loadModels !== true) return;
        void analysis.load();
        void image.load();
    });
    const tabObserver = new MutationObserver(updatePlacement);
    for (const tab of [panel, agentPanel]) tabObserver.observe(tab, { attributes: true, attributeFilter: ['class'] });
    document.addEventListener('st3gg-feature-change', updatePlacement);
    updatePlacement();

    window.ST3GGAgentModels = {
        mountRunPlanner(host, onChoose) {
            const input = node('input', null, 'input');
            input.id = 'nw-run-planning-model';
            input.type = 'text';
            input.dataset.focus = 'plan-model-override';
            input.placeholder = 'Configuration default';
            host.append(node('label', 'Planning model for this run'), input);
            const picker = mountPicker(input, 'planning', null, undefined, { onChoose, defaultLabel: 'Use Configuration default' });
            return picker.syncValue;
        },
        recordUse(id) {
            if (typeof id !== 'string' || !id) return;
            usage[id] = { count: frequency(id) + 1 };
            savePreference(usageKey, usage, true);
            analysis.draw();
        }
    };
})();
