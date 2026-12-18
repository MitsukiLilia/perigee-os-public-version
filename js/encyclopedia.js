// 百科事典（粉丝百科）— v2.308.0 预定
// 任务书：docs/2026-12-06-百科事典-任务书.md
//
// 三条原则（改之前先读）：
// 1. 骨架不花额度：目录和词条骨架每次打开时从「长剧情总结」（broadcast.mergedSummaries）本地现算，不落盘。
//    总结被编辑 / 删除 / 重做时百科自动跟着变。
// 2. 正文点了才写：词条页「编辑这一条」才调一次模型；追记只送新出现的集。
// 3. 只给用户看：AppState.data.encyclopedia（正文 / 手动分类）只有本文件和数据导出/导入会碰。
//    任何平台的提示词都不读它（tests/encyclopedia.test.js 扫全部 js/*.js 守这条线）。
//
// 存档：AppState.data.encyclopedia = {
//   articles: { [词条键]: { sections: [{ text, coveredTitles: [...], at }], updatedAt } },
//   categoryOverrides: { [词条键]: 'person' | 'term' }
// }  —— 惰性初始化，不走迁移。
// 词条键 = 该词第一次出现时的原文写法（主角/立绘卡 = 名字本身）。查存档时按词条的任意写法匹配，
// 这样总结重做后「哪一种写法先出现」变了，已写的正文和手动分类也还找得到。
const Encyclopedia = {
    _stack: [],          // 视图栈：[{ view, ...参数 }]
    _query: '',
    _bound: false,

    // ===== 存档（惰性初始化）=====
    _store() {
        const d = AppState.data;
        if (!d.encyclopedia || typeof d.encyclopedia !== 'object') d.encyclopedia = {};
        const s = d.encyclopedia;
        if (!s.articles || typeof s.articles !== 'object') s.articles = {};
        if (!s.categoryOverrides || typeof s.categoryOverrides !== 'object') s.categoryOverrides = {};
        return s;
    },

    // 按词条的任意写法在 map 里找已存的键（找不到返回 null）
    _storedKey(map, entry) {
        if (!map || !entry) return null;
        if (Object.prototype.hasOwnProperty.call(map, entry.key)) return entry.key;
        for (const n of entry.names) if (Object.prototype.hasOwnProperty.call(map, n)) return n;
        return null;
    },

    // ===== 解析 =====
    _hasKana(s) { return /[぀-ヿ]/.test(s); },
    _isHiraganaOnly(s) { return /^[぀-ゟー・\s]+$/.test(s); },

    // 「关键词：」一行 → [{ original, alts:[...] }]；顶层按 ／（及 / 、）切，括号里的是同一个词的其他写法
    // 不用 TimelineSummary._splitKeywords：它会把写法拆成互不相干的几个词
    _parseKeywordLine(line) {
        const toks = [];
        let depth = 0, cur = '';
        for (const ch of String(line || '')) {
            if (ch === '（' || ch === '(') depth++;
            else if (ch === '）' || ch === ')') depth = Math.max(0, depth - 1);
            if (depth === 0 && (ch === '／' || ch === '/' || ch === '、')) { toks.push(cur); cur = ''; }
            else cur += ch;
        }
        toks.push(cur);
        const out = [];
        toks.forEach(tok => {
            const t = tok.trim();
            if (!t) return;
            const m = t.match(/^(.+?)\s*[（(]\s*(.+?)\s*[）)]$/);
            if (m) {
                const alts = m[2].split(/[、，,／/]/).map(x => x.trim()).filter(Boolean);
                out.push({ original: m[1].trim(), alts });
            } else {
                out.push({ original: t, alts: [] });
            }
        });
        return out;
    },

    // 一集的 raw → 关键词组（第 0 行是【标题】，不算）
    _keywordGroupsFromRaw(raw) {
        const groups = [];
        String(raw || '').split(/\r?\n/).forEach((ln, j) => {
            const m = j > 0 && ln.trim().match(/^关键词\s*[：:]\s*(.*)$/);
            if (m) groups.push(...this._parseKeywordLine(m[1]));
        });
        return groups;
    },

    // 名场面・名台词：「画面情境 —— 「原话」」；没有台词的到画面为止
    _parseQuotes(full) {
        const out = [];
        String(full || '').split(/\r?\n/).forEach(ln => {
            const m = ln.trim().match(/^[・·\-]?\s*名场面\s*[・·]\s*名台词\s*[：:]\s*(.*)$/);
            if (!m) return;
            const body = m[1].trim();
            if (!body) return;
            const dm = body.match(/^([\s\S]*?)\s*(?:——|──|―――?|—)\s*([\s\S]*)$/);
            let scene = body, quote = '';
            if (dm && dm[2].trim()) {
                scene = dm[1].trim();
                quote = dm[2].trim();
                const qm = quote.match(/^「([\s\S]*)」$/);
                if (qm) quote = qm[1].trim();
            }
            out.push({ scene, quote });
        });
        return out;
    },

    // ===== 骨架（现算）=====
    // 返回 { hasSummaries, episodes, entries, persons, terms, quotes, uncovered }
    buildSkeleton() {
        const bc = (AppState.data && AppState.data.broadcast) || {};
        const store = this._store();
        const summaries = Array.isArray(bc.mergedSummaries) ? bc.mergedSummaries.filter(Boolean) : [];

        // 1) 各话
        const episodes = [];
        summaries.forEach(s => {
            const parsed = (typeof TimelineSummary !== 'undefined')
                ? TimelineSummary.parseEpisodeBlocks(s.content, s.titleIndex) : null;
            if (!parsed) return;
            parsed.episodes.forEach(ep => {
                const idx = episodes.length;
                episodes.push({
                    idx,
                    title: ep.title,
                    oneLine: ep.oneLine || '',
                    full: ep.full || '',
                    kwGroups: this._keywordGroupsFromRaw(ep.raw),
                    quotes: this._parseQuotes(ep.full).map(q => ({ ...q, epIdx: idx })),
                });
            });
        });
        const titleSet = new Set(episodes.map(e => e.title));

        // 2) 词条：写法相通的并成一组（并查集）
        const groups = [];
        const parent = [];
        const formIdx = new Map();   // 写法 → 组号
        const find = i => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
        const addGroup = (forms, init) => {
            forms = forms.filter(Boolean);
            const hit = [...new Set(forms.filter(f => formIdx.has(f)).map(f => find(formIdx.get(f))))].sort((a, b) => a - b);
            let gi;
            if (!hit.length) {
                gi = groups.length;
                groups.push({ key: forms[0], originals: [], alts: [], seeded: false, kwEps: new Set() });
                parent.push(gi);
            } else {
                gi = hit[0];
                hit.slice(1).forEach(o => {
                    parent[o] = gi;
                    const g = groups[gi], og = groups[o];
                    og.originals.forEach(x => { if (!g.originals.includes(x)) g.originals.push(x); });
                    og.alts.forEach(x => { if (!g.alts.includes(x)) g.alts.push(x); });
                    og.kwEps.forEach(x => g.kwEps.add(x));
                    g.seeded = g.seeded || og.seeded;
                });
            }
            forms.forEach(f => formIdx.set(f, gi));
            init(groups[gi]);
        };

        // 2a) 人物种子：CP 两位主角 + 动态角色立绘卡（只用 Perigee 已知道的名字）
        const cp = bc.cpSettings || {};
        const seedNames = [cp.cpCharA, cp.cpCharB, ...((Array.isArray(bc.charRefs) ? bc.charRefs : []).map(r => r && r.name))]
            .map(n => String(n || '').trim()).filter(Boolean);
        [...new Set(seedNames)].forEach(name => addGroup([name], g => {
            g.seeded = true;
            if (!g.originals.includes(name)) g.originals.push(name);
        }));

        // 2b) 各集关键词（集标题本身归「各话」，不进词条）
        episodes.forEach(ep => {
            ep.kwGroups.forEach(kg => {
                const forms = [kg.original, ...kg.alts].filter(f => !titleSet.has(f));
                if (!forms.length) return;
                addGroup(forms, g => {
                    if (!titleSet.has(kg.original) && !g.originals.includes(kg.original)) g.originals.push(kg.original);
                    kg.alts.forEach(a => { if (!titleSet.has(a) && !g.alts.includes(a)) g.alts.push(a); });
                    g.kwEps.add(ep.idx);
                });
            });
        });

        // 3) 收尾：标题 / 写法 / 分类 / 登场话数
        const overrides = store.categoryOverrides;
        const entries = [];
        const byForm = new Map();
        groups.forEach((g, gi) => {
            if (find(gi) !== gi) return;
            const names = [...new Set([...g.originals, ...g.alts])];
            // 日语写法优先作主标题：原文本身带假名 → 原文；否则括号里第一个不是纯平假名读音的写法；再否则原文
            const o0 = g.originals[0] || g.key;
            let title = o0;
            if (!this._hasKana(o0)) {
                const ja = g.alts.find(a => !this._isHiraganaOnly(a));
                if (ja) title = ja;
            }
            const entry = { key: g.key, title, names, otherNames: names.filter(n => n !== title), seeded: g.seeded };
            const sk = this._storedKey(overrides, entry);
            const ov = sk ? overrides[sk] : null;
            entry.kind = (ov === 'person' || ov === 'term') ? ov : (g.seeded ? 'person' : 'term');
            // 登场：关键词里列了的集 ∪ 正文里出现写法的集（主角不在关键词里，全靠这一条）
            const eps = new Set(g.kwEps);
            const searchNames = names.filter(n => [...n].length >= 2 || entry.kind === 'person');
            episodes.forEach(ep => {
                if (searchNames.some(n => ep.full.includes(n))) eps.add(ep.idx);
            });
            entry.episodes = [...eps].sort((a, b) => a - b);
            entries.push(entry);
            names.forEach(n => { if (!byForm.has(n)) byForm.set(n, entry); });
        });

        const firstEp = e => (e.episodes.length ? e.episodes[0] : Infinity);
        const persons = entries.filter(e => e.kind === 'person')
            .sort((a, b) => (b.seeded - a.seeded) || (firstEp(a) - firstEp(b)));
        const terms = entries.filter(e => e.kind === 'term').sort((a, b) => firstEp(a) - firstEp(b));

        // 4) 尚未收录：plotProgress 里不在任何一期 coveredPlotIds 的第一集
        let uncovered = null;
        if (summaries.length) {
            const covered = new Set(summaries.flatMap(s => s.coveredPlotIds || []));
            const first = (bc.plotProgress || []).find(p => p && !covered.has(p.id));
            if (first) uncovered = { title: first.title || '' };
        }

        return {
            hasSummaries: summaries.length > 0,
            episodes,
            entries,
            byForm,
            persons,
            terms,
            quotes: episodes.flatMap(ep => ep.quotes),
            uncovered,
        };
    },

    _findEntry(sk, key) {
        return sk.entries.find(e => e.key === key) || sk.byForm.get(key) || null;
    },

    // 这一集里含这个词的第一句（从 full 切；跳过【标题】行，去掉行首标签）
    _sentenceIn(ep, entry) {
        const names = entry.names.filter(Boolean);
        const lines = String(ep.full || '').split(/\r?\n/).slice(1);
        for (const ln0 of lines) {
            const ln = ln0.trim()
                .replace(/^一句话\s*[：:]\s*/, '')
                .replace(/^[・·\-]?\s*名场面\s*[・·]\s*名台词\s*[：:]\s*/, '');
            if (!ln) continue;
            const parts = ln.match(/[^。！？!?]+[。！？!?」』]*/g) || [ln];
            const hit = parts.find(p => names.some(n => p.includes(n)));
            if (hit) return hit.trim();
        }
        return '';
    },

    _relatedQuotes(sk, entry) {
        return sk.quotes.filter(q => entry.names.some(n => q.quote.includes(n) || q.scene.includes(n)));
    },

    // 这个词出现过、但还没被任何一节正文写过的集
    _newEpisodes(sk, entry) {
        const art = this._article(entry);
        if (!art) return entry.episodes.map(i => sk.episodes[i]);
        const covered = new Set(art.sections.flatMap(s => s.coveredTitles || []));
        return entry.episodes.map(i => sk.episodes[i]).filter(ep => !covered.has(ep.title));
    },

    _article(entry) {
        const arts = this._store().articles;
        const k = this._storedKey(arts, entry);
        const a = k ? arts[k] : null;
        return (a && Array.isArray(a.sections) && a.sections.length) ? a : null;
    },

    // ===== 手动分类 =====
    setCategory(key, kind) {
        const sk = this.buildSkeleton();
        const entry = this._findEntry(sk, key);
        if (!entry || (kind !== 'person' && kind !== 'term')) return;
        const ov = this._store().categoryOverrides;
        entry.names.forEach(n => { if (n !== entry.key) delete ov[n]; });
        ov[entry.key] = kind;
        Utils.saveData();
        Utils.showToast(I18n.t(kind === 'person' ? 't.ency_moved_person' : 't.ency_moved_term'));
        this._render();
    },

    // ===== 正文生成 =====
    _buildPrompt(sk, entry, eps, existing) {
        const isPerson = entry.kind === 'person';
        let system = `あなたはファンが書き継ぐ記事型の百科事典（ピクシブ百科事典のような百科）の編集者です。
ユーザーが渡す「各話のあらすじ記録」だけを資料にして、ひとつの項目の記事を日本語で書きます。

【構成】
- 見出しは行頭に「## 」を付けて、単独の行に書く
- ${isPerson ? '人物の項目なので、概要 → 人物像 → 作中での活躍 → 余談 の順' : '用語の項目なので、概要 → 詳細 → 作中での活躍 → 余談 の順'}
- 作中での活躍は話の順に、どの話で何があったかを書く
- 資料から書けることがない見出しは省く。余談は資料から言えることがあるときだけ書く

【書き方】
- 百科事典の記事として、常体（だ・である調）で書く
- ファンが書く記事らしい考察の口ぶりは入れてよい。推測を書くときは、推測だとわかる書き方にする
- 書いてよいのは資料にある事実だけ。資料にない出来事・設定・関係・台詞を足さない
- 台詞を引くときは資料にある原文どおりに引く
- 見出しの「## 」以外に、装飾記号や Markdown の強調は使わない`;
        if (existing) {
            system += `

【追記】
- この項目にはすでに本文がある。既存の本文は参照用で、書き直したり繰り返したりしない
- 新しく渡された話の分だけを、既存の本文の続きとして書く
- 見出しは必要なものだけ付ける`;
        }
        const world = String(((AppState.data.broadcast || {}).worldSetting) || '').trim();
        let user = '';
        if (world) user += `【作品の世界観】\n${world}\n\n`;
        user += `【項目】${entry.title}`;
        if (entry.otherNames.length) user += `（別表記：${entry.otherNames.join('、')}）`;
        user += `\n【分類】${isPerson ? '人物' : '用語'}\n\n`;
        if (existing) user += `【すでに書かれた本文】\n${existing}\n\n`;
        user += `【資料：この項目が出てくる話${existing ? '（今回追記する分）' : ''}】\n${eps.map(ep => ep.full).join('\n\n')}\n\n`;
        user += existing ? '以上の資料から、追記する分だけを書いてください。' : '以上の資料から、この項目の記事を書いてください。';
        return { system, messages: [{ role: 'user', content: user }] };
    },

    async writeArticle(key) {
        const res = await Utils.withLock('ency:' + key, async () => {
            this._render();   // 按钮进入「正在写」态
            const sk = this.buildSkeleton();
            const entry = this._findEntry(sk, key);
            if (!entry) return false;
            const art = this._article(entry);
            const eps = this._newEpisodes(sk, entry);
            if (!eps.length) return false;
            const existing = art ? art.sections.map(s => s.text).join('\n\n') : '';
            const { system, messages } = this._buildPrompt(sk, entry, eps, existing);
            let text;
            try {
                text = await Utils.callChatAPI(messages, system);
            } catch (e) {
                Utils.showToast(I18n.t('t.ency_write_failed', '写作失败：') + ((e && e.message) || ''), 5000);
                return false;
            }
            text = String(text || '').trim();
            if (!text) {
                Utils.showToast(I18n.t('t.ency_write_failed', '写作失败：') + I18n.t('t.ency_write_empty', '模型没有返回内容'), 5000);
                return false;
            }
            const arts = this._store().articles;
            const k = this._storedKey(arts, entry) || entry.key;
            const now = Date.now();
            const section = { text, coveredTitles: eps.map(ep => ep.title), at: now };
            if (art && arts[k]) arts[k].sections.push(section);
            else arts[k] = { sections: [section] };
            arts[k].updatedAt = now;
            Utils.saveData();
            Utils.showToast(I18n.t(art ? 't.ency_appended' : 't.ency_written'));
            return true;
        }, () => Utils.showToast(I18n.t('t.ency_busy', '正在写这一条，请稍候')));
        this._render();   // 成功显示正文；失败按钮复原
        return res;
    },

    // ===== 导航 =====
    init() {
        this._bind();
        if (!this._stack.length) this._stack = [{ view: 'home' }];
        this._render();
    },

    back() {
        if (this._stack.length > 1) {
            this._stack.pop();
            this._render();
            return;
        }
        this._stack = [];
        this._query = '';
        Navigation.goTo('desktop');
    },

    _push(v) {
        this._stack.push(v);
        this._render();
        const body = document.getElementById('encyBody');
        if (body) body.scrollTop = 0;
    },

    openBroadcastSummary() {
        if (typeof Broadcast !== 'undefined') Broadcast.currentTab = 'summary';
        Navigation.goTo('broadcast');
    },

    _bind() {
        if (this._bound) return;
        const body = document.getElementById('encyBody');
        if (!body) return;
        this._bound = true;
        body.addEventListener('click', e => {
            const el = e.target.closest('[data-ency]');
            if (!el || !body.contains(el)) return;
            e.preventDefault();
            const act = el.dataset.ency;
            const key = el.dataset.key;
            switch (act) {
                case 'list': this._push({ view: 'list', kind: el.dataset.kind }); break;
                case 'quotes': this._push({ view: 'quotes' }); break;
                case 'episodes': this._push({ view: 'episodes' }); break;
                case 'entry': this._push({ view: 'entry', key }); break;
                case 'episode': this._push({ view: 'episode', idx: Number(el.dataset.idx) }); break;
                case 'write': this.writeArticle(key); break;
                case 'move': this.setCategory(key, el.dataset.kind); break;
                case 'broadcast': this.openBroadcastSummary(); break;
                case 'anchor': {
                    const t = document.getElementById(el.dataset.target);
                    if (t) t.scrollIntoView({ block: 'start', behavior: 'smooth' });
                    break;
                }
            }
        });
        body.addEventListener('input', e => {
            if (e.target && e.target.id === 'encySearchInput') {
                this._query = e.target.value;
                this._renderSearchResults();
            }
        });
        window.addEventListener('languageChanged', () => {
            if (AppState.currentScreen === 'encyclopedia') this._render();
        });
    },

    // ===== 渲染 =====
    _esc(s) { return Utils.escapeHtml(s); },

    _icon(name) {
        const P = {
            person: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/>',
            term: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>',
            quote: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
            episode: '<rect x="3" y="4" width="18" height="16" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="8" y1="4" x2="8" y2="9"/>',
            search: '<circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>',
            chevron: '<polyline points="9 6 15 12 9 18"/>',
            pen: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
            info: '<circle cx="12" cy="12" r="9"/><line x1="12" y1="11" x2="12" y2="16"/><line x1="12" y1="8" x2="12" y2="8"/>',
        };
        return `<svg class="ency-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name] || ''}</svg>`;
    },

    _entryLink(entry) {
        return `<a class="ency-link" href="#" data-ency="entry" data-key="${this._esc(entry.key)}">${this._esc(entry.title)}</a>`;
    },
    _episodeLink(ep) {
        return `<a class="ency-link" href="#" data-ency="episode" data-idx="${ep.idx}">${this._esc(ep.title)}</a>`;
    },

    _render() {
        const body = document.getElementById('encyBody');
        if (!body) return;
        const cur = this._stack[this._stack.length - 1] || { view: 'home' };
        const sk = this.buildSkeleton();
        const titleEl = document.getElementById('encyHeaderTitle');
        if (titleEl) titleEl.textContent = I18n.t('app.encyclopedia', '百科事典');
        let html = '';
        if (!sk.hasSummaries) html = this._renderEmpty();
        else {
            switch (cur.view) {
                case 'list': html = this._renderList(sk, cur.kind); break;
                case 'quotes': html = this._renderQuotes(sk); break;
                case 'episodes': html = this._renderEpisodes(sk); break;
                case 'entry': html = this._renderEntry(sk, cur.key); break;
                case 'episode': html = this._renderEpisode(sk, cur.idx); break;
                default: html = this._renderHome(sk);
            }
        }
        body.innerHTML = html;
        if (sk.hasSummaries && cur.view === 'home' && this._query) this._renderSearchResults(sk);
    },

    _renderEmpty() {
        return `<div class="ency-empty">
            <div class="ency-empty-ico">${this._icon('term')}</div>
            <div class="ency-empty-title">${this._esc(I18n.t('ency.empty_title', '百科还是空的'))}</div>
            <div class="ency-empty-text">${this._esc(I18n.t('ency.empty_text', '百科是从放送局的「长剧情总结」里长出来的。做完第一期总结，人物、用语、名台词和各话就会出现在这里。'))}</div>
            <button class="ency-btn" data-ency="broadcast">${this._esc(I18n.t('ency.empty_go', '去放送局做总结'))}</button>
        </div>`;
    },

    _uncoveredLine(sk) {
        if (!sk.uncovered) return '';
        return `<div class="ency-notice">${this._icon('info')}<span>${this._esc(I18n.t('ency.uncovered', { title: sk.uncovered.title }))}</span></div>`;
    },

    _renderHome(sk) {
        const row = (attrs, icon, label, count) => `<a class="ency-row" href="#" ${attrs}>
            ${this._icon(icon)}<span class="ency-row-label">${this._esc(label)}</span>
            <span class="ency-row-count">${count}</span>${this._icon('chevron')}</a>`;
        return `<div class="ency-search">${this._icon('search')}
                <input id="encySearchInput" type="search" autocomplete="off" placeholder="${this._esc(I18n.t('ency.search_ph', '搜索词条、台词、各话'))}" value="${this._esc(this._query)}">
            </div>
            <div id="encySearchResults"></div>
            <div id="encyHomeMain"${this._query ? ' style="display:none"' : ''}>
                ${this._uncoveredLine(sk)}
                <div class="ency-section-h">${this._esc(I18n.t('ency.home_index', '目录'))}</div>
                <div class="ency-rows">
                    ${row('data-ency="list" data-kind="person"', 'person', I18n.t('ency.cat_person', '人物'), sk.persons.length)}
                    ${row('data-ency="list" data-kind="term"', 'term', I18n.t('ency.cat_term', '用语'), sk.terms.length)}
                    ${row('data-ency="quotes"', 'quote', I18n.t('ency.cat_quote', '名台词'), sk.quotes.length)}
                    ${row('data-ency="episodes"', 'episode', I18n.t('ency.cat_episode', '各话'), sk.episodes.length)}
                </div>
            </div>`;
    },

    // 本地子串匹配：词条名和其他写法、名台词原文、各话标题和一句话
    search(sk, q) {
        const query = String(q || '').trim().toLowerCase();
        if (!query) return { entries: [], quotes: [], episodes: [] };
        const has = s => String(s || '').toLowerCase().includes(query);
        return {
            entries: sk.entries.filter(e => e.names.some(has) || has(e.title)),
            quotes: sk.quotes.filter(qt => has(qt.quote) || (!qt.quote && has(qt.scene))),
            episodes: sk.episodes.filter(ep => has(ep.title) || has(ep.oneLine)),
        };
    },

    _renderSearchResults(skIn) {
        const box = document.getElementById('encySearchResults');
        const main = document.getElementById('encyHomeMain');
        if (!box) return;
        const q = this._query.trim();
        if (main) main.style.display = q ? 'none' : '';
        if (!q) { box.innerHTML = ''; return; }
        const sk = skIn || this.buildSkeleton();
        const r = this.search(sk, q);
        let html = '';
        if (r.entries.length) {
            html += `<div class="ency-section-h">${this._esc(I18n.t('ency.search_entries', '词条'))}</div><div class="ency-list">`
                + r.entries.map(e => this._entryRow(e)).join('') + '</div>';
        }
        if (r.quotes.length) {
            html += `<div class="ency-section-h">${this._esc(I18n.t('ency.cat_quote', '名台词'))}</div><div class="ency-list">`
                + r.quotes.map(qt => this._quoteItem(sk, qt)).join('') + '</div>';
        }
        if (r.episodes.length) {
            html += `<div class="ency-section-h">${this._esc(I18n.t('ency.cat_episode', '各话'))}</div><div class="ency-list">`
                + r.episodes.map(ep => this._episodeRow(ep)).join('') + '</div>';
        }
        if (!html) html = `<div class="ency-muted ency-pad">${this._esc(I18n.t('ency.search_none', '没有找到'))}</div>`;
        box.innerHTML = html;
    },

    _entryRow(e) {
        const sub = e.otherNames.length ? `<div class="ency-item-sub">${this._esc(e.otherNames.join(' / '))}</div>` : '';
        return `<div class="ency-item">${this._entryLink(e)}${sub}
            <div class="ency-item-meta">${this._esc(I18n.t('ency.appear_count', { n: e.episodes.length }))}</div></div>`;
    },

    _episodeRow(ep) {
        return `<div class="ency-item">${this._episodeLink(ep)}
            ${ep.oneLine ? `<div class="ency-item-text">${this._esc(ep.oneLine)}</div>` : ''}</div>`;
    },

    _quoteItem(sk, qt) {
        const ep = sk.episodes[qt.epIdx];
        const main = qt.quote
            ? `<div class="ency-quote">「${this._esc(qt.quote)}」</div><div class="ency-item-sub">${this._esc(qt.scene)}</div>`
            : `<div class="ency-quote ency-quote-scene">${this._esc(qt.scene)}</div>`;
        return `<div class="ency-item">${main}<div class="ency-item-meta">${ep ? this._episodeLink(ep) : ''}</div></div>`;
    },

    _pageHead(title, sub) {
        return `<div class="ency-page-head"><h1 class="ency-h1">${this._esc(title)}</h1>${sub ? `<div class="ency-h1-sub">${this._esc(sub)}</div>` : ''}</div>`;
    },

    _renderList(sk, kind) {
        const list = kind === 'person' ? sk.persons : sk.terms;
        const title = I18n.t(kind === 'person' ? 'ency.cat_person' : 'ency.cat_term');
        const items = list.length ? list.map(e => this._entryRow(e)).join('')
            : `<div class="ency-muted ency-pad">${this._esc(I18n.t('ency.list_empty', '还没有词条'))}</div>`;
        return this._pageHead(title) + `<div class="ency-list">${items}</div>`;
    },

    _renderQuotes(sk) {
        const items = sk.quotes.length ? sk.quotes.map(qt => this._quoteItem(sk, qt)).join('')
            : `<div class="ency-muted ency-pad">${this._esc(I18n.t('ency.list_empty', '还没有词条'))}</div>`;
        return this._pageHead(I18n.t('ency.cat_quote', '名台词')) + `<div class="ency-list">${items}</div>`;
    },

    _renderEpisodes(sk) {
        return this._pageHead(I18n.t('ency.cat_episode', '各话')) + this._uncoveredLine(sk)
            + `<div class="ency-list">${sk.episodes.map(ep => this._episodeRow(ep)).join('')}</div>`;
    },

    _textBlock(text) {
        return String(text || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean)
            .map(l => `<p>${this._esc(l)}</p>`).join('');
    },

    _renderEpisode(sk, idx) {
        const ep = sk.episodes[idx];
        if (!ep) return `<div class="ency-muted ency-pad">${this._esc(I18n.t('ency.not_found', '这一条已经不在了'))}</div>`;
        const fullBody = String(ep.full).split(/\r?\n/).slice(1).join('\n');
        const kwEntries = [];
        const seen = new Set();
        ep.kwGroups.forEach(kg => {
            const e = sk.byForm.get(kg.original) || kg.alts.map(a => sk.byForm.get(a)).find(Boolean);
            if (e && !seen.has(e.key)) { seen.add(e.key); kwEntries.push(e); }
        });
        const kwHtml = kwEntries.length
            ? `<h2 class="ency-h2">${this._esc(I18n.t('ency.ep_keywords', '这一话的关键词'))}</h2><div class="ency-tags">${kwEntries.map(e => this._entryLink(e)).join('')}</div>`
            : '';
        return this._pageHead(ep.title, ep.oneLine)
            + `<h2 class="ency-h2">${this._esc(I18n.t('ency.ep_summary', '梗概'))}</h2><div class="ency-text">${this._textBlock(fullBody)}</div>`
            + kwHtml;
    },

    // 正文文本 → [{ type:'h'|'p', text }]
    _parseArticle(text) {
        return String(text || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean).map(l => {
            const m = l.match(/^#{1,6}\s*(.+)$/) || l.match(/^■\s*(.+)$/);
            return m ? { type: 'h', text: m[1].trim() } : { type: 'p', text: l.replace(/\*\*/g, '') };
        });
    },

    _renderEntry(sk, key) {
        const entry = this._findEntry(sk, key);
        if (!entry) return `<div class="ency-muted ency-pad">${this._esc(I18n.t('ency.not_found', '这一条已经不在了'))}</div>`;
        const isPerson = entry.kind === 'person';
        const art = this._article(entry);
        const newEps = this._newEpisodes(sk, entry);
        const busy = Utils.isLocked('ency:' + entry.key);
        const toc = [];

        // 正文
        let articleHtml = '';
        if (art) {
            let hn = 0;
            art.sections.forEach((s, si) => {
                if (si > 0) {
                    const d = new Date(s.at || 0);
                    const date = isNaN(d.getTime()) ? '' : `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
                    articleHtml += `<div class="ency-append-mark">${this._esc(I18n.t('ency.appended_mark', { date }))}</div>`;
                }
                this._parseArticle(s.text).forEach(b => {
                    if (b.type === 'h') {
                        const id = `encyA${hn++}`;
                        toc.push({ id, text: b.text, sub: true });
                        articleHtml += `<h2 class="ency-h2" id="${id}">${this._esc(b.text)}</h2>`;
                    } else {
                        articleHtml += `<p>${this._esc(b.text)}</p>`;
                    }
                });
            });
        }
        let actionHtml = '';
        if (!art) {
            actionHtml = `<button class="ency-btn" data-ency="write" data-key="${this._esc(entry.key)}"${busy || !entry.episodes.length ? ' disabled' : ''}>
                ${this._icon('pen')}<span>${this._esc(busy ? I18n.t('ency.writing', '正在写…') : I18n.t('ency.write', '编辑这一条'))}</span></button>`;
            if (!entry.episodes.length) actionHtml += `<div class="ency-muted">${this._esc(I18n.t('ency.write_no_ep', '这个词还没在任何一话里出现，暂时没有可写的内容'))}</div>`;
        } else if (newEps.length) {
            actionHtml = `<div class="ency-notice">${this._icon('info')}<span>${this._esc(I18n.t('ency.has_new', '有新内容，可以追记'))}</span></div>
                <button class="ency-btn" data-ency="write" data-key="${this._esc(entry.key)}"${busy ? ' disabled' : ''}>
                ${this._icon('pen')}<span>${this._esc(busy ? I18n.t('ency.writing', '正在写…') : I18n.t('ency.append', '追记'))}</span></button>`;
        }

        // 登场话数
        const epLinks = entry.episodes.map(i => this._episodeLink(sk.episodes[i])).join('');
        // 各集里的那一句
        const lines = entry.episodes.map(i => {
            const ep = sk.episodes[i];
            const s = this._sentenceIn(ep, entry);
            return s ? `<li><span>${this._esc(s)}</span><span class="ency-cite">（${this._episodeLink(ep)}）</span></li>` : '';
        }).filter(Boolean).join('');
        const quotes = this._relatedQuotes(sk, entry);

        const blocks = [];
        blocks.push({ id: 'encyS1', h: I18n.t('ency.sec_appear', { n: entry.episodes.length }),
            body: epLinks ? `<div class="ency-tags">${epLinks}</div>` : `<div class="ency-muted">${this._esc(I18n.t('ency.no_appear', '还没有出现过'))}</div>` });
        if (lines) blocks.push({ id: 'encyS2', h: I18n.t('ency.sec_lines', '各话里的记述'), body: `<ul class="ency-ul">${lines}</ul>` });
        if (quotes.length) blocks.push({ id: 'encyS3', h: I18n.t('ency.sec_quotes', '相关名台词'), body: `<div class="ency-list">${quotes.map(q => this._quoteItem(sk, q)).join('')}</div>` });
        blocks.push({ id: 'encyS4', h: I18n.t('ency.sec_article', '正文'), body: `<div class="ency-text">${articleHtml}</div>${actionHtml}` });

        const tocItems = [];
        blocks.forEach(b => {
            tocItems.push(`<li><a class="ency-link" href="#" data-ency="anchor" data-target="${b.id}">${this._esc(b.h)}</a></li>`);
            if (b.id === 'encyS4') toc.forEach(t => tocItems.push(`<li class="ency-toc-sub"><a class="ency-link" href="#" data-ency="anchor" data-target="${t.id}">${this._esc(t.text)}</a></li>`));
        });

        const moveKind = isPerson ? 'term' : 'person';
        const moveLabel = I18n.t(isPerson ? 'ency.move_term' : 'ency.move_person');
        const head = `<div class="ency-page-head">
                <div class="ency-kind">${this._esc(I18n.t(isPerson ? 'ency.cat_person' : 'ency.cat_term'))}</div>
                <h1 class="ency-h1">${this._esc(entry.title)}</h1>
                ${entry.otherNames.length ? `<div class="ency-h1-sub">${this._esc(entry.otherNames.join(' / '))}</div>` : ''}
                <button class="ency-btn-small" data-ency="move" data-key="${this._esc(entry.key)}" data-kind="${moveKind}">${this._esc(moveLabel)}</button>
            </div>`;
        const tocHtml = `<div class="ency-toc"><div class="ency-toc-h">${this._esc(I18n.t('ency.toc', '目录'))}</div><ol>${tocItems.join('')}</ol></div>`;
        return head + tocHtml + blocks.map(b => `<h2 class="ency-h2" id="${b.id}">${this._esc(b.h)}</h2>${b.body}`).join('');
    },
};
window.Encyclopedia = Encyclopedia;
