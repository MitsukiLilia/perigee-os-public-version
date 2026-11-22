// 长剧情总结 — 纯逻辑（v2.281.0）：token 估算 / 时间线统计 / 按标题切块 / 关键词触发
// 无 DOM、无存档写入；先于 world-context.js 加载。消费方：world-context.js（注入）、broadcast.js（细条）
const TimelineSummary = {
    // 估算系数（未实测，只此一处）
    TOKEN_PER_ASCII: 0.25,
    TOKEN_PER_OTHER: 0.67,

    DEFAULTS: { threshold: 100000, auto: false, keepRecent: 3, magazine: true },

    estimateTokens(text) {
        if (!text) return 0;
        let ascii = 0, other = 0;
        for (const ch of String(text)) {
            if (ch.codePointAt(0) < 128) ascii++; else other++;
        }
        return Math.ceil(ascii * this.TOKEN_PER_ASCII + other * this.TOKEN_PER_OTHER);
    },

    // 读 broadcast.summaryConfig，缺省/非法值回落默认
    getConfig(broadcast) {
        const sc = (broadcast && broadcast.summaryConfig) || {};
        const d = this.DEFAULTS;
        const threshold = Number(sc.threshold);
        const keepRecent = Number(sc.keepRecent);
        return {
            threshold: Number.isFinite(threshold) && threshold > 0 ? threshold : d.threshold,
            auto: typeof sc.auto === 'boolean' ? sc.auto : d.auto,
            keepRecent: Number.isInteger(keepRecent) && keepRecent >= 0 ? keepRecent : d.keepRecent,
            magazine: typeof sc.magazine === 'boolean' ? sc.magazine : d.magazine,
        };
    },

    // 覆盖判定与 world-context.js 一致（合并总结 + 旧字段）
    timelineStats(broadcast) {
        const b = broadcast || {};
        const merged = b.mergedSummaries || [];
        const legacyPlot = b.plotSummaries || [];
        const legacyOff = b.officialSummaries || [];
        const plotCovered = new Set([
            ...merged.flatMap(s => (s && s.coveredPlotIds) || []),
            ...legacyPlot.flatMap(s => (s && s.coveredIds) || []),
        ]);
        const offCovered = new Set([
            ...merged.flatMap(s => (s && s.coveredInfoIds) || []),
            ...legacyOff.flatMap(s => (s && s.coveredIds) || []),
        ]);
        let uncovered = 0;
        (b.plotProgress || []).forEach(p => {
            if (!plotCovered.has(p.id)) uncovered += this.estimateTokens(p.title) + this.estimateTokens(p.content);
        });
        (b.officialInfo || []).forEach(e => {
            if (!offCovered.has(e.id)) uncovered += this.estimateTokens(e.title) + this.estimateTokens(e.content);
        });
        let summaries = 0;
        [...merged, ...legacyPlot, ...legacyOff].forEach(s => { summaries += this.estimateTokens(s && s.content); });
        return { uncovered, summaries, total: uncovered + summaries };
    },

    // 「关键词：」行 → 词表；按 ／ / 、 切，「原文（日语）」拆成两个词，去重
    _splitKeywords(line) {
        // 顶层按 ／ / 、 切；括号里的 、 是同一个词的并列日语写法，不在顶层切开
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
            if (m) { out.push(m[1].trim(), ...m[2].split(/[、，,／/]/).map(x => x.trim())); } else { out.push(t); }
        });
        return out.filter(Boolean);
    },

    // 以独占一行的「【标题】」为界切块；标题来自该期 titleIndex；一个都没找到返回 null
    parseEpisodeBlocks(content, titles) {
        if (typeof content !== 'string' || !Array.isArray(titles) || !titles.length) return null;
        const titleSet = new Set(titles.map(t => String(t).trim()).filter(Boolean));
        const lines = content.split(/\r?\n/);
        const starts = [];
        lines.forEach((ln, i) => {
            const m = ln.trim().match(/^【([\s\S]+)】$/);
            if (m && titleSet.has(m[1].trim())) starts.push({ i, title: m[1].trim() });
        });
        if (!starts.length) return null;

        const head = lines.slice(0, starts[0].i).join('\n').trim();
        let tail = '';
        const episodes = starts.map((st, k) => {
            const end = k + 1 < starts.length ? starts[k + 1].i : lines.length;
            let block = lines.slice(st.i, end);
            if (k === starts.length - 1) {
                // 结尾进度行（及其后内容）归 tail
                let ti = -1;
                block.forEach((ln, j) => { if (j > 0 && ln.trim().startsWith('截至本总结')) ti = j; });
                if (ti > 0) { tail = block.slice(ti).join('\n').trim(); block = block.slice(0, ti); }
            }
            while (block.length > 1 && !block[block.length - 1].trim()) block.pop();
            let oneLine = '';
            const kwRaw = [];
            const fullLines = [];
            block.forEach((ln, j) => {
                const s = ln.trim();
                const km = j > 0 && s.match(/^关键词\s*[：:]\s*(.*)$/);
                if (km) { kwRaw.push(km[1]); return; }
                const om = j > 0 && !oneLine && s.match(/^一句话\s*[：:]\s*(.*)$/);
                if (om) oneLine = om[1].trim();
                fullLines.push(ln);
            });
            const keywords = [];
            const seen = new Set();
            [st.title, ...kwRaw.flatMap(l => this._splitKeywords(l))].forEach(w => {
                if (!seen.has(w)) { seen.add(w); keywords.push(w); }
            });
            while (fullLines.length > 1 && !fullLines[fullLines.length - 1].trim()) fullLines.pop();
            return { title: st.title, oneLine, keywords, full: fullLines.join('\n'), raw: block.join('\n') };
        });
        return { head, episodes, tail };
    },

    // 关键词触发：大小写不敏感子串匹配；<2 字的词忽略；≥10 集时出现在超过 dfRatio 集里的词失效；
    // 按命中词数降序（同数取较新的）取 maxHits 集，再随机补 recall 集
    selectTriggered(episodes, scanText, { maxHits = 15, dfRatio = 0.3, recall = 2, rng = Math.random } = {}) {
        const eps = Array.isArray(episodes) ? episodes : [];
        const n = eps.length;
        const kwLists = eps.map(ep => {
            const set = new Set();
            ((ep && ep.keywords) || []).forEach(w => {
                const k = String(w).trim().toLowerCase();
                if ([...k].length >= 2) set.add(k);
            });
            return set;
        });
        const disabled = new Set();
        if (n >= 10) {
            const df = new Map();
            kwLists.forEach(set => set.forEach(k => df.set(k, (df.get(k) || 0) + 1)));
            df.forEach((c, k) => { if (c / n > dfRatio) disabled.add(k); });
        }
        const scan = String(scanText || '').toLowerCase();
        const hits = [];
        if (scan) {
            kwLists.forEach((set, idx) => {
                let c = 0;
                set.forEach(k => { if (!disabled.has(k) && scan.includes(k)) c++; });
                if (c > 0) hits.push({ idx, c });
            });
        }
        hits.sort((a, b) => b.c - a.c || b.idx - a.idx);
        const selected = new Set(hits.slice(0, Math.max(0, maxHits)).map(h => h.idx));
        const pool = [];
        for (let i = 0; i < n; i++) if (!selected.has(i)) pool.push(i);
        for (let r = 0; r < recall && pool.length; r++) {
            const j = Math.min(pool.length - 1, Math.floor(rng() * pool.length));
            selected.add(pool.splice(j, 1)[0]);
        }
        return selected;
    },

    PROGRESS_PREFIX: '截至本总结，最新已发生的剧情节点为：',

    // 内容里有「一句话：」或「关键词：」行 = 已是总结格式（草稿箱发布时打 summaryForm 用）
    isSummaryForm(text) {
        return /^[ \t]*(一句话|关键词)[ \t]*[：:]/m.test(String(text || ''));
    },

    _stripProgressLines(text) {
        return String(text || '').split(/\r?\n/).filter(ln => !ln.trim().startsWith('截至本总结')).join('\n').trim();
    },

    // 一期总结的拼装（不压第二遍）：
    // episodes = [{ title, content, verbatim }] 按集顺序；verbatim=true 的集原样搬（【标题】+ content），其余从模型输出按标题切出
    // hasSummaryForm=false（范围内没有总结格式的集）→ 模型输出原样（trim），与旧行为一致
    // 否则：head（剧情开始前情报段）在前，各集按顺序，结尾进度行本地写；送模型的集有一集切不出 → { ok:false }
    assembleSummary({ episodes, output, hasSummaryForm } = {}) {
        const eps = Array.isArray(episodes) ? episodes : [];
        if (!hasSummaryForm) {
            if (typeof output !== 'string' || !output.trim()) return { ok: false };
            return { ok: true, content: output.trim() };
        }
        if (!eps.length) return { ok: false };
        const sent = eps.filter(e => !e.verbatim);
        const fromModel = [];
        let head = '';
        if (sent.length) {
            const parsed = this.parseEpisodeBlocks(typeof output === 'string' ? output : '', sent.map(e => e.title));
            if (!parsed) return { ok: false };
            // 顺序匹配：同名标题也按出现先后各取一块
            let ptr = 0;
            for (const e of sent) {
                const t = String(e.title).trim();
                let j = ptr;
                while (j < parsed.episodes.length && parsed.episodes[j].title !== t) j++;
                if (j >= parsed.episodes.length) return { ok: false };
                fromModel.push(this._stripProgressLines(parsed.episodes[j].raw));
                ptr = j + 1;
            }
            head = this._stripProgressLines(parsed.head);
        } else {
            head = this._stripProgressLines(output);
        }
        let k = 0;
        const blocks = eps.map(e => e.verbatim
            ? `【${String(e.title).trim()}】\n${String(e.content || '').trim()}`
            : fromModel[k++]);
        const last = String(eps[eps.length - 1].title).trim();
        const content = [head, ...blocks].filter(Boolean).join('\n\n') + `\n\n${this.PROGRESS_PREFIX}${last}`;
        return { ok: true, content };
    },
};
window.TimelineSummary = TimelineSummary;
