/* Inline word search shared by the reading and editing versions of the page. */
function createPageWordSearch({ modes, searchApi, ayahApi, navigate, editor }) {
    const node = (tag, classes = '', text = '') => {
        const el = document.createElement(tag);
        el.className = classes;
        el.textContent = text;
        return el;
    };
    const button = (text, classes, type = 'button') => {
        const el = node('button', `btn btn-sm ${classes}`, text);
        el.type = type;
        return el;
    };
    const input = (tag, label) => {
        const el = node(tag, tag === 'select' ? 'form-select form-select-sm' : 'form-control form-control-sm');
        el.setAttribute('aria-label', label);
        if (tag !== 'select') el.placeholder = label;
        return el;
    };
    const output = () => {
        const el = node('p', 'small mb-1');
        el.setAttribute('role', 'status');
        return el;
    };
    const option = (value, text) => new Option(text, value);
    const get = async (url, params, signal) => {
        const response = await fetch(params ? `${url}?${new URLSearchParams(params)}` : url, { signal });
        if (!response.ok) throw new Error('Read failed');
        return response.json();
    };
    const post = async (url, data) => {
        const response = await fetch(url, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
        });
        if (response.status === 401) throw new Error('انتهت جلسة التعديل. سجّل الدخول ثم أعد المحاولة.');
        if (!response.ok) throw new Error('تعذّر الحفظ.');
        return response.json();
    };

    let current;
    function reset() {
        current?.request?.abort();
        current = null;
    }

    function paint(state) {
        state.buttons.forEach((el, i) => {
            const on = state.selection?.includes(i) || false;
            el.setAttribute('aria-pressed', on);
            el.classList.toggle('active', on);
        });
    }

    function renderResult(result, label, focal) {
        const { surah, ayah, page, words, matches } = result;
        const card = node('article', 'card card-body mb-2');
        card.dataset.readerResult = `${surah}:${ayah}`;
        const heading = node('h3', 'h6', `${result.name} [${surah}:${ayah}] · صفحة ${page}`);
        const ayahText = node('p', 'quran-text mb-1');
        words.forEach((word, idx) => {
            if (idx) ayahText.append(' ');
            ayahText.append(matches.includes(idx) ? node('mark', '', word) : word);
        });
        const go = button('إظهار الآية في الصفحة', 'btn-outline-primary align-self-start');
        go.addEventListener('click', () => navigate(surah, ayah, page));
        card.append(heading, ayahText,
            node('p', 'small text-muted mb-2', `${label} · المطابق: ${matches.map(i => words[i]).join('، ')}`), go);
        for (const [word, note, href] of result.analyses) {
            const source = node('a', 'small', `${word}: ${note}`);
            source.href = href;
            card.append(source);
        }
        if (editor) card.append(resultEditor(result, focal));
        return card;
    }

    function resultEditor({ surah, ayah }, focal) {
        const panel = node('details', 'border-top mt-2 pt-2');
        const status = output();
        panel.append(node('summary', 'fw-bold', 'تعديل المواضيع والروابط والملاحظات'), status);
        let loaded = false;
        let busy = false;
        panel.addEventListener('toggle', async () => {
            if (!panel.open || loaded || busy) return;
            busy = true;
            status.textContent = 'جارٍ تحميل بيانات التعديل…';
            try {
                const [details, topics] = await Promise.all([
                    get(ayahApi, { surah, ayah }), get(editor.topicsApi),
                ]);
                buildEditor(details, topics);
                loaded = true;
                status.textContent = '';
            } catch { status.textContent = 'تعذّر تحميل بيانات التعديل. أغلق القسم وافتحه للمحاولة مجددًا.'; }
            finally { busy = false; }
        });

        function buildEditor(details, topics) {
            const controls = node('fieldset', 'd-grid gap-2');
            panel.append(controls);
            function form(title, fields, submitText, action) {
                const el = node('form', 'border rounded p-2 d-grid gap-2');
                const save = button(submitText, 'btn-outline-success align-self-start', 'submit');
                const report = output();
                el.append(node('div', 'fw-bold', title), ...fields, save, report);
                el.addEventListener('submit', async event => {
                    event.preventDefault();
                    // Snapshot inputs before disabling the editor during the write.
                    const operation = action();
                    controls.disabled = true;
                    report.textContent = '';
                    try { report.textContent = await operation; }
                    catch (error) { report.textContent = error.message || 'تعذّر الحفظ.'; }
                    finally { controls.disabled = false; }
                });
                controls.append(el);
                return el;
            }

            const ids = new Set(details.assigned_topic_ids);
            const topicList = node('div', 'small', '');
            const topicSelect = input('select', 'اختر موضوعًا موجودًا');
            const newTopic = input('input', 'أو اكتب اسم موضوع جديد');
            newTopic.maxLength = 150;
            const refreshTopics = () => {
                topicList.textContent = topics.filter(t => ids.has(t.id)).map(t => t.name).join('، ') || 'لا توجد مواضيع مرتبطة.';
                topicSelect.replaceChildren(option('', 'اختر موضوعًا موجودًا'), ...topics.filter(t => !ids.has(t.id)).map(t => option(t.id, t.name)));
            };
            refreshTopics();
            form('مواضيع الآية', [topicList, topicSelect, newTopic], 'ربط الموضوع بالآية', async () => {
                const newName = newTopic.value.trim();
                let id = Number(topicSelect.value);
                if (newName) {
                    topics = await get(editor.topicsApi);
                    if (!topics.some(t => t.name === newName)) {
                        await post(editor.createTopicApi, { name: newName });
                        topics = await get(editor.topicsApi);
                    }
                    id = topics.find(t => t.name === newName)?.id;
                    editor.refreshTopics(topics);
                }
                if (!id) return 'اختر موضوعًا أو اكتب اسم موضوع جديد.';
                // Preserve assignments added since this result editor was opened.
                const latest = await get(ayahApi, { surah, ayah });
                const { data } = await post(editor.setTopicsApi, { surah, ayah, topic_ids: [...new Set([...latest.assigned_topic_ids, id])] });
                ids.clear();
                data.assigned_topic_ids.forEach(topicId => ids.add(topicId));
                newTopic.value = '';
                refreshTopics();
                editor.refreshFocal(data);
                return 'تم ربط الموضوع.';
            });

            if (surah !== focal.surah || ayah !== focal.ayah) {
                const comment = input('textarea', 'ملاحظة الربط');
                comment.rows = 2;
                comment.required = true;
                const existing = node('ul', 'small my-0');
                const addLinkComment = text => existing.append(node('li', '', text || 'رابط بلا ملاحظة'));
                details.custom_links.filter(l => l.linked_surah === focal.surah && l.linked_ayah === focal.ayah)
                    .forEach(l => addLinkComment(l.link_comment));
                form(`الروابط المخصصة (تبادلية) مع الآية [${focal.surah}:${focal.ayah}]`, [existing, comment], 'ربط النتيجة بالآية المحددة', async () => {
                    const link_comment = comment.value.trim();
                    if (!link_comment) return 'اكتب ملاحظة الربط.';
                    const { data } = await post(editor.linkApi, {
                        source_surah: focal.surah, source_ayah: focal.ayah,
                        target_surah: surah, target_ayah: ayah, link_comment,
                    });
                    addLinkComment(link_comment);
                    comment.value = '';
                    editor.refreshFocal(data);
                    return 'تم حفظ الرابط التبادلي.';
                });
            }

            const notes = node('ul', 'small my-0');
            details.notes.forEach(n => notes.append(node('li', '', n.note_text)));
            const note = input('textarea', 'ملاحظة جديدة للآية الناتجة');
            note.rows = 2;
            note.required = true;
            form('الملاحظات الخاصة بالآية', [notes, note], 'إضافة ملاحظة', async () => {
                const note_text = note.value.trim();
                if (!note_text) return 'اكتب الملاحظة أولًا.';
                await post(editor.noteApi, { surah, ayah, note_text });
                notes.append(node('li', '', note_text));
                note.value = '';
                if (surah === focal.surah && ayah === focal.ayah) editor.refreshFocal(await get(ayahApi, { surah, ayah }));
                return 'تم حفظ الملاحظة.';
            });
        }
        return panel;
    }

    function build(focal) {
        const section = node('section', 'p-3 border-bottom bg-light');
        section.dataset.readerSearch = '';
        section.hidden = true;
        const form = node('form', 'd-flex flex-wrap align-items-end gap-2');
        const query = input('input', 'اللفظ أو العبارة');
        query.maxLength = 1600;
        const mode = input('select', 'طريقة البحث');
        for (const [value, [label]] of Object.entries(modes)) mode.append(option(value, label));
        mode.value = 'phrase';
        mode.append(option('root', 'من الجذر نفسه (عيّنة د ي ن)'));
        const method = node('p', 'small text-muted my-2');
        const status = output();
        const results = node('div');
        const more = button('عرض المزيد من النتائج', 'btn-outline-primary');
        more.hidden = true;
        const clear = button('مسح التحديد', 'btn-outline-secondary');
        for (const [label, field] of [['اللفظ أو العبارة', query], ['طريقة البحث', mode]]) {
            const wrapper = node('label', 'flex-grow-1', label);
            wrapper.append(field);
            form.append(wrapper);
        }
        form.append(button('تتبّع اللفظ', 'btn-primary', 'submit'), clear);
        section.append(node('h2', 'h6', 'تتبّع اللفظ'), form, method, status, results, more);
        const state = { section, focal, selection: [], anchor: null, buttons: [], request: null };
        let submitted;
        let nextOffset;
        function updateMethod() {
            method.textContent = modes[mode.value]?.[1] || 'لا تتاح المطابقة بالجذر إلا لكلمة موثّقة ضمن العيّنة.';
            query.disabled = ['shared', 'root'].includes(mode.value);
        }
        mode.addEventListener('change', updateMethod);
        updateMethod();
        state.pick = i => {
            const start = state.anchor === null ? i : Math.min(state.anchor, i);
            const end = state.anchor === null ? i : Math.max(state.anchor, i);
            state.anchor = state.anchor === null ? i : null;
            state.selection = Array.from({ length: end - start + 1 }, (_, index) => start + index);
            query.value = focal.words.slice(start, end + 1).map(w => w.word_text).join(' ');
            paint(state);
            section.hidden = false;
        };
        function clearSelection() {
            state.anchor = null;
            state.selection = [];
            paint(state);
        }
        clear.addEventListener('click', () => {
            const focus = state.buttons[state.selection[0]] || state.buttons[0];
            state.request?.abort();
            state.request = null;
            clearSelection();
            query.value = '';
            submitted = undefined;
            nextOffset = null;
            results.replaceChildren();
            status.textContent = '';
            more.hidden = true;
            section.hidden = true;
            focus?.focus({ preventScroll: true });
        });
        query.addEventListener('input', clearSelection);

        async function fetchResults(offset) {
            state.request?.abort();
            const request = new AbortController();
            state.request = request;
            more.hidden = true;
            status.textContent = 'جارٍ البحث…';
            try {
                const data = await get(searchApi, { ...submitted, offset }, request.signal);
                if (state.request !== request || request.signal.aborted) return;
                status.textContent = data.error || (data.total ? `${data.total} نتيجة · ${data.explanation}` : 'لم يُعثر على نتائج.');
                for (const result of data.results) results.append(renderResult(result, data.label, focal));
                nextOffset = data.next_offset;
                more.hidden = nextOffset === null;
            } catch {
                if (request.signal.aborted) return;
                status.textContent = 'تعذّر تحميل نتائج البحث.';
                more.hidden = !offset;
            }
        }

        form.addEventListener('submit', event => {
            event.preventDefault();
            state.request?.abort();
            state.anchor = null;
            results.replaceChildren();
            more.hidden = true;
            if (!query.value.trim() && !query.disabled) { status.textContent = 'اختر كلمة أو اكتب عبارة للبحث.'; return; }
            submitted = { surah: focal.surah, ayah: focal.ayah, mode: mode.value, q: query.value.trim() };
            if (state.selection.length === 1) submitted.position = state.selection[0] + 1;
            fetchResults(0);
        });
        more.addEventListener('click', () => fetchResults(nextOffset));
        return state;
    }

    return {
        reset,
        detach() { if (current) current.section.remove(); return current; },
        mount(container, focal, preserved) {
            current = preserved || build(focal);
            const state = current;
            container.querySelector('[data-reader-search-slot]').append(state.section);
            state.buttons = [...container.querySelectorAll('[data-word-index]')];
            state.buttons.forEach((el, i) => el.addEventListener('click', () => state.pick(i)));
            paint(state);
        },
    };
}
