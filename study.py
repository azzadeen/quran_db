"""Deterministic word search for the Quran page view and editor."""
from collections import Counter, defaultdict
from contextlib import closing
from bisect import bisect_right
from itertools import groupby
import re
import unicodedata

from flask import Blueprint, abort, jsonify, redirect, request, url_for


MODES = {
    'phrase': ('العبارة نفسها', 'كلمات كاملة متتابعة، دون تشكيل، وفق الرسم المبسّط المخزّن.'),
    'vocal': ('اللفظ نفسه مضبوطًا', 'كلمات كاملة متتابعة مع الحركات والشدة؛ تُوحّد ألف الوصل مع الألف العادية، وتُتجاهل علامات الوقف وبعض علامات الضبط الإضافية.'),
    'plain': ('نفس الرسم دون تشكيل', 'كلمة كاملة وفق الرسم المبسّط المخزّن، بلا فصل للسوابق.'),
    'contains': ('يحتوي على النص (جزء من كلمة)', 'جزء من كلمة دون تشكيل؛ لا يدلّ التطابق على وحدة الجذر.'),
    'shared': ('ألفاظ مشتركة بين الآيتين', 'كلمات كاملة مشتركة مع الآية المحورية؛ تُقدّم العبارات الأطول ثم الكلمات الأقل ورودًا.'),
}

# Manually aligned sample from the source, not a complete root index. The
# expected spelling guards against silently attaching tags to a changed corpus.
ROOT_SAMPLE = {
    (1, 4, 3): ('ٱلدِّينِ', 'اسم: دِين؛ في هذا السياق الحساب والجزاء.'),
    (2, 282, 5): ('تَدَايَنتُم', 'فعل من الصيغة السادسة.'),
    (2, 282, 6): ('بِدَيْنٍ', 'باء الجر + اسم مجرور (دَيْن).'),
    (12, 76, 19): ('دِينِ', 'اسم: دِين؛ فسّره الطبري هنا بالحكم والقضاء أو السلطان.'),
    (37, 53, 7): ('لَمَدِينُونَ', 'لام التوكيد + اسم مفعول.'),
    (56, 86, 5): ('مَدِينِينَ', 'اسم مفعول.'),
}


def vocal_key(text):
    return re.sub(r'[\u0610-\u061a\u0640\u06d6-\u06ed\u08d3-\u08ff]', '',
                  unicodedata.normalize('NFC', text)).replace('ٱ', 'ا')


def plain_key(text):
    text = re.sub(r'[\u064b-\u065f\u0670]', '', vocal_key(text))
    text = text.translate(str.maketrans('أإآٱةى', 'ااااهي'))
    return re.sub(r'[^\u0621-\u064a]', '', text)


def matching_words(words, terms, mode):
    if mode == 'contains':
        return [i for i, word in enumerate(words) if terms[0] in word]
    width = len(terms)
    return sorted({i + j for i in range(len(words) - width + 1)
                   if words[i:i + width] == terms for j in range(width)})


def register_study(app, connect, names, page_starts):
    bp = Blueprint('study', __name__, url_prefix='/study')
    reader_page_starts = tuple(page_starts)

    def verses(sql='', params=()):
        with closing(connect()) as db:
            rows = db.execute('SELECT surah, ayah, word_text, word_simple_text FROM words '
                              + sql + ' ORDER BY surah, ayah, word_num, id', params).fetchall()
        return [dict(s=s, a=a, name=names[s], ref=f'{s}:{a}', words=[r['word_text'] for r in group],
                     simple=[r['word_simple_text'] or '' for r in group])
                for (s, a), entries in groupby(rows, lambda r: (r['surah'], r['ayah']))
                for group in [list(entries)]]

    @bp.app_context_processor
    def reader_modes():
        return {'reader_search_modes': MODES}

    def root_items():
        items = {}
        for (s, a, position), (expected, note) in ROOT_SAMPLE.items():
            v = items.get((s, a))
            if v is None:
                v = next(iter(verses('WHERE surah = ? AND ayah = ?', (s, a))), None)
            if v and len(v['words']) >= position and v['words'][position - 1] == expected:
                items[(s, a)] = v
                v.setdefault('matches', []).append(position - 1)
                v.setdefault('analyses', []).append((expected, note,
                    f'https://corpus.quran.com/wordmorphology.jsp?location=({s}:{a}:{position})'))
        return list(items.values())

    @bp.get('/')
    def home():
        return redirect(url_for('index'))

    @bp.get('/mushaf/<int:s>/<int:a>')
    @bp.get('/ayah/<int:s>/<int:a>')
    def legacy_verse(s, a):
        if not verses('WHERE surah = ? AND ayah = ?', (s, a)):
            abort(404)
        return redirect(url_for('index', page=bisect_right(reader_page_starts, (s, a)), surah=s, ayah=a))

    def find_matches(focal, query, mode):
        if mode not in MODES:
            abort(400)
        key = vocal_key if mode == 'vocal' else plain_key
        terms = [key(w) for w in query.split()]
        results = []
        error = None
        if query and (not all(terms) or (mode in ('plain', 'contains') and len(terms) != 1)):
            error = 'أدخل كلمة واحدة لهذا الخيار، أو اختر البحث عن عبارة.'
        elif terms or mode == 'shared':
            corpus = verses()
            if mode == 'shared':
                source = [plain_key(w) for w in focal['simple']]
                frequencies = Counter(w for v in corpus for w in set(map(plain_key, v['simple'])) if w)
            for v in corpus:
                words = [key(w) for w in v['words' if mode == 'vocal' else 'simple']]
                if mode == 'shared':
                    if v['ref'] == focal['ref']:
                        continue
                    overlap = (set(source) & set(words)) - {''}
                    indexes = [i for i, w in enumerate(words) if w in overlap]
                    if not indexes:
                        continue
                    # Longest consecutive overlap, then inverse verse frequency.
                    previous = [0] * (len(source) + 1)
                    longest = 0
                    for word in words:
                        previous = [0] + [previous[i] + 1 if word and word == w else 0
                                          for i, w in enumerate(source)]
                        longest = max(longest, max(previous))
                    v['rank'] = (longest, sum(1 / frequencies[w] for w in sorted(overlap)))
                else:
                    indexes = matching_words(words, terms, mode)
                if indexes:
                    v['matches'] = indexes
                    results.append(v)
            if mode == 'shared':
                results.sort(key=lambda v: v['rank'], reverse=True)
        return results, error

    @bp.get('/reader-search')
    def reader_search():
        s, a = (request.args.get(key, type=int) for key in ('surah', 'ayah'))
        focal = next(iter(verses('WHERE surah = ? AND ayah = ?', (s, a))), None)
        if not focal:
            abort(404)
        mode = request.args.get('mode', 'phrase')
        query = request.args.get('q', '').strip()[:1600]
        if mode == 'root':
            pos = request.args.get('position', type=int)
            sample = ROOT_SAMPLE.get((s, a, pos))
            supported = sample and 1 <= pos <= len(focal['words']) and focal['words'][pos - 1] == sample[0]
            results = root_items() if supported else []
            error = None if supported else 'اختر كلمة لها تحليل موثّق في عيّنة الجذر د ي ن.'
            label, explanation = 'من الجذر نفسه', 'عيّنة موثّقة من المدوّنة اللغوية للقرآن، وليست حصرًا لمواضع الجذر.'
        else:
            results, error = find_matches(focal, query, mode)
            label, explanation = MODES[mode]
        offset = max(0, request.args.get('offset', 0, type=int))
        batch = results[offset:offset + 40]
        topic_ids = defaultdict(list)
        if batch:
            placeholders = ', '.join('(?, ?)' for _ in batch)
            params = [value for v in batch for value in (v['s'], v['a'])]
            with closing(connect()) as db:
                rows = db.execute('SELECT surah, ayah, topic_id FROM ayah_topics '
                                  f'WHERE (surah, ayah) IN (VALUES {placeholders})', params)
                for row in rows:
                    topic_ids[(row['surah'], row['ayah'])].append(row['topic_id'])
        return jsonify(total=len(results), error=error, label=label, explanation=explanation,
                       next_offset=offset + len(batch) if offset + len(batch) < len(results) else None,
                       results=[dict(surah=v['s'], ayah=v['a'], name=v['name'], words=v['words'],
                                      matches=v['matches'], analyses=v.get('analyses', []),
                                      assigned_topic_ids=topic_ids[(v['s'], v['a'])],
                                     page=bisect_right(reader_page_starts, (v['s'], v['a']))) for v in batch])

    app.register_blueprint(bp)
