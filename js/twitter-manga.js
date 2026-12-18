// twitter-manga.js — 推特漫画（v2.311 任务书 docs/2026-12-14-推特漫画-任务书.md）。
// 插画师的粉丝推偶尔是一页小漫画：推文模型写分镜（MANGA / MANGA_LAYOUT / MANGA_Pn），
// 这里负责：提示词部件、解析、版式卡、拼成一次 NovelAI V5 整页请求、漫画画风（按画师固定）、
// 黑白的颜色词换深浅、图上叠字（日文／中文切换）。
// 只在生图开着且 provider 是 NovelAI 时出现；缺这个文件时推特照常工作（调用点全部 typeof 守卫）。
// 加载顺序：twitter.js → thread → social → spaces → profile → manga（见 index.html）。
Object.assign(Twitter, {
    // ===== 版式卡（第一版 5 张）=====
    // rects：每格在整页上的矩形（0〜1，阅读顺序＝上→下、同段右→左），叠字用。
    // textRects：叠字时用的区域（不填＝同 rects）。splash 的大格要避开右上角嵌的小格。
    // pos：拼进 NovelAI 提示词的位置词；big：大格（0 起的下标，null＝没有）；
    // desc：整页的版式描述；mood：写进规则段的一行（日语）。
    _MANGA_LAYOUTS: {
        rows4: {
            format: '4koma', size: '640x1536', big: null,
            rects: [{ x: 0, y: 0, w: 1, h: 0.25 }, { x: 0, y: 0.25, w: 1, h: 0.25 }, { x: 0, y: 0.5, w: 1, h: 0.25 }, { x: 0, y: 0.75, w: 1, h: 0.25 }],
            pos: ['top panel', 'second panel', 'third panel', 'bottom panel'],
            desc: 'four equal horizontal panels stacked vertically',
            mood: '（4koma・4コマ）: 同じ大きさの横長4段、上から P1〜P4'
        },
        drop: {
            format: '1page', size: '832x1216', big: 3,
            rects: [{ x: 0, y: 0, w: 1, h: 0.3 }, { x: 0.5, y: 0.3, w: 0.5, h: 0.27 }, { x: 0, y: 0.3, w: 0.5, h: 0.27 }, { x: 0, y: 0.57, w: 1, h: 0.43 }],
            pos: ['top panel', 'middle right panel', 'middle left panel', 'bottom panel large'],
            desc: 'wide top panel, two small panels side by side in the middle, large bottom panel',
            mood: '（1page・4コマ）: 上の横長 P1 → 中段の右 P2・左 P3 → 下の大きいコマ P4。日常の小さな出来事、前振りから反応へ'
        },
        burst: {
            format: '1page', size: '832x1216', big: 3,
            rects: [{ x: 0.667, y: 0, w: 0.333, h: 0.3 }, { x: 0.333, y: 0, w: 0.334, h: 0.3 }, { x: 0, y: 0, w: 0.333, h: 0.3 }, { x: 0, y: 0.3, w: 1, h: 0.7 }],   // 真接口：上面三格约占 1/4 高
            pos: ['top right narrow panel', 'top middle narrow panel', 'top left narrow panel', 'bottom panel large'],
            desc: 'three narrow vertical panels side by side at the top, one large panel filling the lower two thirds of the page',
            mood: '（1page・4コマ）: 上に細いコマ 右 P1・中 P2・左 P3 → 下の大きいコマ P4。ときめき・気づき・驚き'
        },
        face: {
            format: '1page', size: '832x1216', big: 2,
            rects: [{ x: 0.5, y: 0, w: 0.5, h: 0.55 }, { x: 0, y: 0, w: 0.5, h: 0.55 }, { x: 0, y: 0.55, w: 1, h: 0.45 }],
            pos: ['top right tall panel', 'top left tall panel', 'bottom panel large'],
            desc: 'two tall panels side by side at the top, one wide panel at the bottom',
            mood: '（1page・3コマ）: 上に縦長 右 P1・左 P2 → 下の大きい横長 P3。にらみ合い・告白の直前・見つめ合い'
        },
        splash: {
            format: '1page', size: '832x1216', big: 0,
            rects: [{ x: 0, y: 0, w: 1, h: 1 }, { x: 0.6, y: 0.03, w: 0.37, h: 0.26 }],
            textRects: [{ x: 0, y: 0.32, w: 1, h: 0.68 }, null],
            pos: ['full page panel large', 'small inset panel at top right corner'],
            desc: 'full page splash panel, small inset panel at the top right corner',
            mood: '（1page・2コマ）: ページ全体の大きい1枚 P1＋右上に嵌めた小さいコマ P2（同じ瞬間の表情アップなど。P1→P2 の掛け合いにはしない）。登場・名場面'
        }
    },

    // 漫画請求は V5 固定（4.5 は整页分格未验证）
    _MANGA_MODEL: 'nai-diffusion-5-full',
    // 一页最多 6 人次（NovelAI 分角色上限）
    _MANGA_MAX_SLOTS: 6,

    // 漫画自己的负面（不动）
    _MANGA_NEG_BASE: ['text', 'speech bubble', 'english text', 'japanese text', 'signature', 'watermark'],
    // 设置里的默认负面拼进来前剔除的词（整词比对）
    _MANGA_NEG_STRIP: ['comic', 'manga', 'panels', 'multiple panels', '4koma', 'border', 'frame', 'multiple views', 'split screen'],
    _MANGA_NEG_STRIP_TONE: ['monochrome', 'greyscale', 'screentone', 'halftone'],

    // ===== 漫画画风（按画师固定）=====
    // w＝比例（彩色 6、黑白局部上色 1、纯黑白 3）。vertical＝叠字默认竖排。
    // tone（彩色网点）v2.311.1 停用：w 为 0 不再挑中，留着定义是因为已经画好的页靠它判断竖排。
    // 它的份额并给紧挨着的 color，其他画师按 handle 算出的画风不变。
    _MANGA_STYLES: [
        { id: 'color', w: 6, vertical: false },
        { id: 'tone', w: 0, vertical: true },
        { id: 'spot', w: 1, vertical: true },
        { id: 'mono', w: 3, vertical: true }
    ],
    _MANGA_TONE_PAGE: 'monochrome, greyscale, screentone, ink, clean lineart',
    _MANGA_TONE_CHAR: 'monochrome, greyscale',

    // ===== mono 的颜色词映射（只在拼接时换，放送局里填的 tag 不改）=====
    // 发色：浅 → white hair；中间色 → grey hair, screentone hair；深 → black hair。判断顺序 dark → light → mid。
    // 瞳色：含颜色词的「xxx eyes」去掉。其他：去掉颜色词保留名词，black / white 保留。认不出的原样保留。
    _MANGA_MONO_MAP: {
        hairDark: ['black', 'dark', 'navy', 'jet', 'ebony'],
        hairLight: ['silver', 'white', 'platinum', 'blonde', 'blond', 'light', 'pale', 'pastel', 'cream', 'ash', 'beige'],
        hairMid: ['red', 'blue', 'green', 'purple', 'pink', 'orange', 'brown', 'grey', 'gray', 'aqua', 'teal', 'cyan', 'violet',
            'lavender', 'yellow', 'gold', 'golden', 'magenta', 'turquoise', 'auburn', 'crimson', 'scarlet', 'maroon', 'indigo',
            'emerald', 'amber', 'chestnut', 'copper', 'mint', 'lime', 'sky'],
        // 衣服等：这些颜色词（连同前面的 light/dark 等修饰）去掉
        colors: ['red', 'blue', 'green', 'purple', 'pink', 'orange', 'brown', 'grey', 'gray', 'aqua', 'teal', 'cyan', 'violet',
            'lavender', 'yellow', 'gold', 'golden', 'magenta', 'turquoise', 'crimson', 'scarlet', 'maroon', 'indigo', 'emerald',
            'amber', 'navy', 'silver', 'beige', 'khaki', 'cream', 'mint', 'lime', 'tan', 'blonde', 'platinum'],
        modifiers: ['light', 'dark', 'pale', 'deep', 'bright', 'pastel', 'vivid'],
        // 双色・挑染：按主色处理，这些附加 tag 直接去掉
        dropHair: ['two-tone hair', 'multicolored hair', 'streaked hair', 'gradient hair', 'colored inner hair', 'colored tips', 'split-color hair'],
        dropHairSuffix: ['streaks', 'streak', 'tips', 'inner hair', 'highlights'],
        eyeExtra: ['heterochromia']
    },

    // ===== 提示词部件 =====
    // 漫画的频率由程序控制（task-085：只写「1割くらい」时模型每批都想画一条）：
    // 每批粉丝推按这个概率带上漫画部件，带上时最多 1 条；没带的批次提示词与 v2.310.0 逐字一致。
    _MANGA_BATCH_CHANCE: 0.35,
    _mangaBatchRoll() { return Math.random() < this._MANGA_BATCH_CHANCE; },

    // 生图开着 且 推特板块生效 provider 是 NovelAI 且 这一批抽中 → { decide, format, rules }；否则 null。
    // decide 插在 IMAGE_CHARS 后（先定是不是漫画，再写 BRIEF/TAGS）；format 插在 IMAGE_TAGS 后；rules 接在最后。
    _mangaPromptParts() {
        if (typeof PixivIllust === 'undefined' || !this._hasImageApi()) return null;
        const cfg = (PixivIllust.resolveModuleConfig('twitter') || {}).config;
        if (!cfg || cfg.provider !== 'novelai') return null;
        if (!this._mangaBatchRoll()) return null;
        const L = this._MANGA_LAYOUTS;
        const cards = Object.keys(L).map(id => `- ${id}${L[id].mood}`).join('\n');
        return {
            decide: `MANGA: [IMAGE_TYPE が art で、この絵ツイートを漫画にする時だけ 4koma か 1page。通常の1枚絵と art 以外は NONE。漫画の時は下の指定にかかわらず、IMAGE_BRIEF はこの漫画の話の要約1〜2文、IMAGE_TAGS は NONE]`,
            format: `MANGA_LAYOUT: [MANGA が 4koma / 1page の時だけ。下の版式から1つ（4koma は rows4）。MANGA が NONE なら MANGA_LAYOUT と MANGA_Pn の行は書かない]
MANGA_P1: [1コマ目]
MANGA_P2: [2コマ目。以下、選んだ版式のコマ数ぶん MANGA_Pn を続ける]`,
            rules: `【漫画の描き方】（MANGA）
- 今回の絵ツイート（doujin_artist / fanart_share）のうち、漫画にしてよいのは1件だけ（しなくてもよい）。本文も漫画の投稿（または共有）らしくする
- 1コマ1行: [SCENE] 景別・場所 [CHAR1|名前] … [CHAR2|名前] … TEXT: 「…」（…） TL: 「…」（…）。TEXT・TL 以外は IMAGE_TAGS と同じ英語の Danbooru tag で、] の直後にコロンは付けない
- 1page は1つの場面・数秒のやり取り。4koma は起承転結、P4 に落ち
- コマは「カメラ」：隣のコマは景別を変える。手・小物だけのコマは [CHAR] を置かず [SCENE] だけでよい。目元・後ろ姿など本人の色が要るコマは [CHARn|名前] を置き close-up / from behind などで絞る
- いちばん感情の強い瞬間を、版式の大きいコマに当てる
- 各コマはそれだけで描ける内容にする（「同上」禁止）。人物が出るコマでは毎回、服装（default_outfit か具体的な服）と場所を書く。読む順は上から、同じ段は右から左
- ページ全体で [CHAR] は合計6つまで（同じ人が3コマに出れば3つ）。背景の群衆は [SCENE] に crowd
- MANGA_Pn の [SCENE] には人数（1girl など）・画質・コマ割りの tag を書かない（漫画では自動で付く。通常の1枚絵の IMAGE_TAGS は上の書き方のまま）
- TEXT は日本語で0〜2句、読む順に：「」はセリフ、（）は心の声、6字以内のかなは擬音、それ以外はナレーション。TL は同じ句数・同じ順の中国語（簡体字）で、「」（）はそのまま使う。字のないコマは TEXT も TL も書かない
- セリフは控えめ。字のないコマがあってよい。セリフが指すものは画面に見えていること
- 二人の間の動作は絵と同じく source#/target#/mutual#。外見固定キャラの書き方・default_outfit も絵と同じ
版式（MANGA_LAYOUT）:
${cards}`
        };
    },

    // ===== 解析 =====
    // 推文块 → { format, layout, panels:[{tags,text,tl}] }；无效（NONE、版式不认识、格数对不上、一格都解析不出）→ null
    _parseManga(block) {
        const s = String(block || '');
        const strip = v => String(v || '').trim().replace(/^\[\s*/, '').replace(/\s*\]$/, '').trim();
        const isNone = v => !v || /^(none|なし|無し)/i.test(v);
        const mRaw = strip((s.match(/^MANGA:[ \t]*(.+)$/m) || [])[1]);
        if (isNone(mRaw)) return null;
        let format = null;
        if (/^(4\s*koma|4コマ|四コマ|4-koma)/i.test(mRaw)) format = '4koma';
        else if (/^(1\s*page|1ページ|1-page|one\s*page)/i.test(mRaw)) format = '1page';
        if (!format) return null;
        const lRaw = strip((s.match(/^MANGA_LAYOUT:[ \t]*(.+)$/m) || [])[1]).toLowerCase();
        let layout = (lRaw.match(/^[a-z0-9]+/) || [])[0] || '';
        if (!layout && format === '4koma') layout = 'rows4';
        const card = this._MANGA_LAYOUTS[layout];
        if (!card) return null;
        // 格式以版式为准：rows4 → 4koma，其他 → 1page
        format = card.format;
        const byNum = new Map();
        const re = /^MANGA_P(\d+):[ \t]*(.+)$/gm;
        let m;
        while ((m = re.exec(s)) !== null) {
            const n = parseInt(m[1], 10);
            if (!byNum.has(n)) byNum.set(n, m[2].trim());
        }
        const panels = [];
        for (let i = 1; i <= card.rects.length; i++) {
            if (!byNum.has(i)) return null;   // 少了补不了
            const p = this._parseMangaPanel(byNum.get(i));
            if (!p) return null;
            panels.push(p);
        }
        return { format, layout, panels };
    },

    // 一格一行：[SCENE] … [CHARn|名前] … TEXT: … TL: …
    _parseMangaPanel(line) {
        let s = String(line || '').trim().replace(/^\[\s*(?=\[)/, '');
        const cut = (re) => {
            const i = s.search(re);
            if (i < 0) return '';
            const rest = s.slice(i).replace(re, '').trim();
            s = s.slice(0, i).trim();
            return rest;
        };
        const tlRaw = cut(/(?:^|\s)TL[:：]/);
        const textRaw = cut(/(?:^|\s)TEXT[:：]/);
        const none = v => !v || /^(none|なし|無し)$/i.test(v);
        const tags = s.replace(/\s+/g, ' ').trim().slice(0, 600);
        if (!tags) return null;
        const text = none(textRaw) ? '' : textRaw.slice(0, 200);
        const tl = (!text || none(tlRaw)) ? '' : tlRaw.slice(0, 200);
        return { tags, text, tl };
    },

    // ===== 漫画画风 =====
    // 粉丝推才有；handle 哈希按比例挑一种。关注的画师第一次的结果记在 fanFriends 上（mangaStyleId）。
    _mangaStyleFor(tweet) {
        const styles = this._MANGA_STYLES;
        const norm = h => String(h || '').replace(/^@/, '').toLowerCase();
        const h = norm(tweet && tweet.authorHandle);
        if (!tweet || tweet.source !== 'fan' || !h) return 'color';
        const t = this._ensureData();
        const friend = (t.fanFriends || []).find(f => norm(f.handle) === h);
        if (friend && friend.mangaStyleId && styles.some(x => x.w > 0 && x.id === friend.mangaStyleId)) return friend.mangaStyleId;
        const key = 'manga:' + h;
        let x = 0;
        for (let i = 0; i < key.length; i++) x = (x * 31 + key.charCodeAt(i)) >>> 0;
        const total = styles.reduce((a, b) => a + b.w, 0);
        let r = x % total, picked = styles[0].id;
        for (const st of styles) { if (r < st.w) { picked = st.id; break; } r -= st.w; }
        if (friend) friend.mangaStyleId = picked;
        return picked;
    },

    // ===== 拼成一次 NovelAI 请求 =====
    _mangaSplitTags(s) {
        return String(s || '').split(',').map(x => x.trim()).filter(Boolean);
    },
    // 比对用：去掉 {} [] () 和 NAI 权重写法，小写
    _mangaBareTag(tag) {
        return String(tag || '').trim().replace(/^-?\d+(?:\.\d+)?::/, '').replace(/::$/, '')
            .replace(/^[\s{[(]+|[\s})\]]+$/g, '').replace(/_/g, ' ').trim().toLowerCase();
    },
    _mangaFilterNegative(neg, style) {
        const drop = new Set([...this._MANGA_NEG_STRIP, ...(style === 'color' ? [] : this._MANGA_NEG_STRIP_TONE)]);
        return this._mangaSplitTags(neg).filter(t => !drop.has(this._mangaBareTag(t))).join(', ');
    },
    // 一个 tag 列表里的性别（1girl / 1boy / 1other …）→ 'girl' | 'boy' | 'other' | ''
    _mangaGenderOf(tags) {
        for (const t of this._mangaSplitTags(tags)) {
            const b = this._mangaBareTag(t);
            if (/^1?girl$|^woman$|^female$/.test(b)) return 'girl';
            if (/^1?boy$|^man$|^male$/.test(b)) return 'boy';
            if (/^1?other$/.test(b)) return 'other';
        }
        return '';
    },
    _mangaCountWords(counts) {
        const w = (n, one, many) => n === 1 ? one : `${n}${many}`;
        return [
            counts.girl ? w(counts.girl, '1girl', 'girls') : '',
            counts.boy ? w(counts.boy, '1boy', 'boys') : '',
            counts.other ? w(counts.other, '1other', 'others') : ''
        ].filter(Boolean).join(', ');
    },
    // 场景段里的人数词去掉（整页的人数词由程序按出场角色算）
    _mangaStripCountTags(s) {
        return this._mangaSplitTags(s).filter(t => !/^(\d+\+?\s*(girls?|boys?|others?)|multiple (girls|boys)|no humans)$/.test(this._mangaBareTag(t))).join(', ');
    },

    // mono：颜色词换深浅。tags 字符串 → 字符串
    _mangaMonoColors(tags) {
        const M = this._MANGA_MONO_MAP;
        const words = b => b.split(/[\s-]+/).filter(Boolean);
        const out = [];
        let hairDone = false;
        for (const raw of this._mangaSplitTags(tags)) {
            const b = this._mangaBareTag(raw);
            // 双色・挑染的附加 tag
            if (M.dropHair.includes(b)) continue;
            if (/ hair$/.test(b) === false && M.dropHairSuffix.some(sfx => b.endsWith(' ' + sfx)) && words(b).some(w => M.colors.includes(w) || M.hairDark.includes(w) || w === 'white')) continue;
            // 发色
            const hm = b.match(/^(.+) hair$/);
            if (hm) {
                const ws = words(hm[1]);
                let tone = null;
                if (ws.some(w => M.hairDark.includes(w))) tone = 'dark';
                else if (ws.some(w => M.hairLight.includes(w))) tone = 'light';
                else if (ws.some(w => M.hairMid.includes(w))) tone = 'mid';
                if (tone) {
                    if (hairDone) continue;   // 第二个发色（双色的副色）去掉
                    hairDone = true;
                    if (tone === 'dark') out.push('black hair');
                    else if (tone === 'light') out.push('white hair');
                    else out.push('grey hair', 'screentone hair');
                    continue;
                }
                out.push(raw);
                continue;
            }
            // 瞳色
            if (M.eyeExtra.includes(b)) continue;
            const em = b.match(/^(.+) eyes$/);
            if (em && words(em[1]).some(w => M.colors.includes(w) || w === 'black' || w === 'white')) continue;
            // 其他颜色形容词：去掉颜色词（连同 light/dark 等修饰），保留名词；black / white 保留
            const ws = words(b);
            if (ws.some(w => M.colors.includes(w))) {
                const kept = ws.filter(w => !M.colors.includes(w) && !M.modifiers.includes(w));
                if (kept.length) out.push(kept.join(' '));
                continue;
            }
            out.push(raw);
        }
        return [...new Set(out)].join(', ');
    },

    // manga → { positive, negative, charCaptions, charUcs, size, model, defaultNegative, meta }
    // opts.style（不传＝color）、opts.defaultNegative（设置里的默认负面，拼进来前剔除冲突词）
    _buildMangaRequest(manga, opts) {
        const o = opts || {};
        const style = this._MANGA_STYLES.some(x => x.id === o.style) ? o.style : 'color';
        const card = this._MANGA_LAYOUTS[manga && manga.layout];
        if (!card || !manga.panels || manga.panels.length !== card.rects.length) return null;
        const P = PixivIllust;
        const storedChars = P.getStoredCharTags();
        const toned = style !== 'color';
        const charTone = (style === 'spot' || style === 'mono');
        const nameRe = /\[CHAR\d*(?:\s*[|:：]\s*([^\]]*))?\]\s*(.+?)(?=\[CHAR|\n*$)/gs;

        const seen = new Map();    // 出场角色（去重）→ 性别
        const slots = [];          // { panel, name, caption, content, pos }
        const sceneLines = [];
        manga.panels.forEach((p, i) => {
            const pos = card.pos[i];
            let raw = String(p.tags || '').trim();
            const hasChar = /\[CHAR/.test(raw);
            let scene;
            let caps = [];
            let names = [];
            if (!hasChar) {
                scene = P._applyDefaultOutfit(raw.replace(/\[SCENE\]\s*[:：]?/g, '').trim().replace(/^[\s,]+|[\s,]+$/g, ''), '');
            } else {
                // 场景自己切：[SCENE] 后面直接是 [CHAR 时，parseTagPromptOutput 的场景正则会把整段人物吞进场景。
                // 人物部分前面垫一个占位场景再交给它合并（固定外貌＋该段内容，default_outfit → 常服），它的 positive 不用。
                const at = raw.search(/\[CHAR/);
                const sceneText = raw.slice(0, at).replace(/\[SCENE\]\s*[:：]?/g, '').trim().replace(/\n/g, ', ').replace(/^[\s,]+|[\s,]+$/g, '');
                raw = raw.slice(at);
                const parsed = P.parseTagPromptOutput('[SCENE] _ ' + raw, storedChars);
                scene = P._applyDefaultOutfit(sceneText, '');
                caps = parsed.charCaptions || [];
                names = [...raw.matchAll(nameRe)].map(m => ({ name: (m[1] || '').trim(), content: (m[2] || '').trim().replace(/\n/g, ', ').replace(/^[\s,:：]+|[\s,]+$/g, '') }));
            }
            scene = this._mangaStripCountTags(scene);
            sceneLines.push(scene ? `${pos}: ${scene}` : pos);
            caps.forEach((cap, j) => {
                const nm = names[j] || { name: '', content: '' };
                const stored = P.findStoredChar(nm.name, storedChars);
                const key = stored ? 'S:' + stored.name : (nm.name ? 'N:' + P._normCharName(nm.name) : `U:${i}:${j}`);
                const gender = this._mangaGenderOf(stored ? stored.tags : nm.content) || this._mangaGenderOf(cap);
                if (!seen.has(key) || (!seen.get(key) && gender)) seen.set(key, gender);
                slots.push({ panel: i + 1, name: stored ? stored.name : nm.name, caption: cap, content: nm.content, pos, gender });
            });
        });

        const counts = { girl: 0, boy: 0, other: 0 };
        seen.forEach(g => { if (g) counts[g]++; });
        const n = card.rects.length;
        const common = card.format === '4koma'
            ? `4koma, comic, manga, vertical strip, ${n} panels, panel borders, white gutters, no text`
            : `comic, manga page, ${n} panels, panel borders, white gutters, no text`;

        const max = this._MANGA_MAX_SLOTS;
        const native = slots.slice(0, max);
        const overflow = slots.slice(max);
        const colorMap = s => style === 'mono' ? this._mangaMonoColors(s) : s;
        const charCaptions = native.map(sl => [colorMap(sl.caption), charTone ? this._MANGA_TONE_CHAR : '', sl.pos].filter(Boolean).join(', '));
        // 多出的人不占位置：「位置词: girl/boy＋动作」并进 positive（不带固定外貌）
        const overflowLines = overflow.map(sl => {
            const body = colorMap(P._applyDefaultOutfit(sl.content, ''));
            return `${sl.pos}: ${[sl.gender && sl.gender !== 'other' ? sl.gender : '', body].filter(Boolean).join(', ')}`;
        });

        const positive = [
            this._mangaCountWords(counts), common, toned ? this._MANGA_TONE_PAGE : '', card.desc,
            ...sceneLines, ...overflowLines
        ].filter(Boolean).join(', ');
        const negative = [...this._MANGA_NEG_BASE, ...(style === 'mono' ? ['color', 'colorful'] : [])].join(', ');
        return {
            positive,
            negative,
            charCaptions,
            charUcs: charCaptions.map(() => ''),   // 第一版不做自动 uc（接口留着）
            size: card.size,
            model: this._MANGA_MODEL,
            defaultNegative: this._mangaFilterNegative(o.defaultNegative || '', style),
            meta: {
                layout: manga.layout, style,
                slots: native.map(sl => `P${sl.panel}:${sl.name || '?'}`),
                overflow: overflow.map(sl => `P${sl.panel}:${sl.name || '?'}`)
            }
        };
    },

    // ===== 生成 =====
    // _generateTweetImages 遇到 tweet.image.manga 时调这里。返回 true＝成功、false＝失败、'skip'＝当前不是 NovelAI（保持占位，不降级成插画）
    async _generateMangaImage(tweet) {
        const resolved = PixivIllust.resolveModuleConfig('twitter');
        const config = resolved.config;
        if (!config || config.provider !== 'novelai') {
            console.log('[Twitter Manga] provider is not NovelAI, skip:', tweet.id);
            return 'skip';
        }
        const style = this._mangaStyleFor(tweet);
        const nai = resolved.nai || AppState.data.novelaiSettings || {};
        const req = this._buildMangaRequest(tweet.image.manga, { style, defaultNegative: nai.defaultNegative || '' });
        if (!req) return false;
        const artStyle = this._artStyleFor(tweet);
        const blobs = await PixivIllust.dispatchGenerate({
            positivePrompt: req.positive, negativePrompt: req.negative,
            size: req.size, count: 1, config, charCaptions: req.charCaptions, charUcs: req.charUcs,
            moduleKey: 'twitter', model: req.model, defaultNegativeOverride: req.defaultNegative,
            styleOverride: artStyle ? artStyle.prompt : undefined
        });
        if (!blobs || !blobs.length) {
            console.error('[Twitter Manga] No image returned for tweet:', tweet.id);
            return false;
        }
        const id = 'tw_illust_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
        await IllustGallery.save(id, blobs[0]);
        tweet.image.manga.style = style;
        tweet.image.manga.size = req.size;
        tweet.image.generatedImageId = id;
        tweet.image.genPrompt = {
            scene: req.positive, chars: req.charCaptions, style: artStyle ? (artStyle.name || '') : '', source: 'manga',
            manga: req.meta
        };
        Utils.saveData();
        const card = (typeof document !== 'undefined' && document.querySelector)
            ? document.querySelector(`.tw-image-card[data-tweet-id="${tweet.id}"]`) : null;
        if (card) {
            const url = await IllustGallery.getUrl(id);
            if (url) card.outerHTML = this._renderMangaCard(tweet, card.dataset ? card.dataset.isNpc : 'true', url);
        }
        return true;
    },

    // ===== 显示：图上叠字 =====
    _mangaTlOn: new Set(),   // 切成中文的推文 id（只在内存里，不存档）

    // 一格的 TEXT → [{ kind: 'speech'|'thought'|'sfx'|'narration', text }]
    // kindsHint：同一格日文的分类（TL 句数相同时沿用，中文拟声靠不了片假名判断）
    _mangaClassify(raw, kindsHint) {
        const s = String(raw || '').trim();
        if (!s) return [];
        const items = [];
        const re = /「([^」]*)」?|『([^』]*)』?|[（(]([^）)]*)[）)]?|([^「『（(]+)/g;
        let m;
        while ((m = re.exec(s)) !== null) {
            if (m[0] === '') { re.lastIndex++; continue; }
            if (m[1] != null || m[2] != null) { const t = (m[1] != null ? m[1] : m[2]).trim(); if (t) items.push({ kind: 'speech', text: t }); }
            else if (m[3] != null) { const t = m[3].trim(); if (t) items.push({ kind: 'thought', text: t }); }
            else {
                const t = (m[4] || '').trim();
                if (!t) continue;
                const bare = t.replace(/[\s!！?？…‥・、。,.~〜～♪♡]/g, '');
                const kana = /^[ぁ-ゟ゠-ヿー]+$/.test(bare);
                const sfx = bare.length > 0 && bare.length <= 6 && (kana || /[！!]$/.test(t));
                items.push({ kind: sfx ? 'sfx' : 'narration', text: t });
            }
        }
        if (kindsHint && kindsHint.length === items.length) items.forEach((it, i) => { it.kind = kindsHint[i]; });
        return items.slice(0, 3);
    },

    _mangaIsVertical(style) {
        const st = this._MANGA_STYLES.find(x => x.id === style);
        return !!(st && st.vertical);
    },

    // 叠字层的内容（每格一个容器，按版式卡的矩形放）
    _mangaOverlayHtml(manga, style, useTl) {
        const card = this._MANGA_LAYOUTS[manga && manga.layout];
        if (!card) return '';
        const pct = v => (Math.round(v * 10000) / 100) + '%';
        return (manga.panels || []).map((p, i) => {
            const rect = (card.textRects && card.textRects[i]) || card.rects[i];
            if (!rect) return '';
            const ja = this._mangaClassify(p.text);
            const items = (useTl && p.tl) ? this._mangaClassify(p.tl, ja.map(x => x.kind)) : ja;
            if (!items.length) return '';
            const talk = items.filter(x => x.kind === 'speech' || x.kind === 'thought')
                .map(x => `<span class="tw-mg-bubble tw-mg-${x.kind}">${this._esc(x.text)}</span>`).join('');
            const sfx = items.filter(x => x.kind === 'sfx').map(x => `<span class="tw-mg-sfx">${this._esc(x.text)}</span>`).join('');
            const narr = items.filter(x => x.kind === 'narration').map(x => `<span class="tw-mg-narr">${this._esc(x.text)}</span>`).join('');
            return `<div class="tw-mg-panel" style="left:${pct(rect.x)};top:${pct(rect.y)};width:${pct(rect.w)};height:${pct(rect.h)}">`
                + (narr ? `<div class="tw-mg-narrs">${narr}</div>` : '')
                + (talk ? `<div class="tw-mg-talk">${talk}</div>` : '')
                + sfx + '</div>';
        }).join('');
    },

    _mangaRatio(manga) {
        const card = this._MANGA_LAYOUTS[manga && manga.layout];
        const size = (manga && manga.size) || (card && card.size) || '832x1216';
        const [w, h] = size.split('x').map(Number);
        return (w > 0 && h > 0) ? { w, h } : { w: 832, h: 1216 };
    },

    // 叠字层＋「訳」按钮（卡片和全屏共用）
    _mangaLayerHtml(tweet) {
        const manga = tweet.image.manga;
        const style = manga.style || 'color';
        const on = this._mangaTlOn.has(tweet.id);
        const hasTl = (manga.panels || []).some(p => p.tl);
        const idJs = this._escJsAttr(tweet.id);
        const idAttr = this._esc(tweet.id);
        const btn = hasTl
            ? `<button type="button" class="tw-manga-tl-btn${on ? ' is-on' : ''}" data-tweet-id="${idAttr}" title="${this._esc(I18n.t('tw.manga_tl_title', '切换日文／中文'))}" onclick="event.stopPropagation();Twitter._toggleMangaTl('${idJs}')">${this._esc(I18n.t('tw.manga_tl_btn', '译'))}</button>`
            : '';
        return `<div class="tw-manga-layer ${this._mangaIsVertical(style) ? 'tw-mg-v' : 'tw-mg-h'}" data-tweet-id="${idAttr}">${this._mangaOverlayHtml(manga, style, on)}</div>${btn}`;
    },

    // 时间线／详情的漫画卡（竖图比例整页）。src 不传＝懒加载（_loadGeneratedImages 填）
    _renderMangaCard(tweet, isNpcStr, src) {
        const img = tweet.image;
        const r = this._mangaRatio(img.manga);
        const idJs = this._escJsAttr(img.generatedImageId);
        const npcAttr = isNpcStr != null ? ` data-is-npc="${this._esc(String(isNpcStr))}"` : '';
        const imgTag = src
            ? `<img src="${src}" class="tw-generated-img tw-manga-img" alt="${this._esc(img.description || '')}">`
            : `<img src="" data-illust-id="${this._esc(img.generatedImageId)}" class="tw-generated-img tw-manga-img" alt="${this._esc(img.description || '')}">`;
        return `<div class="tw-image-card tw-image-generated tw-manga" data-tweet-id="${this._esc(tweet.id)}"${npcAttr} style="aspect-ratio:${r.w} / ${r.h}" onclick="event.stopPropagation();Twitter._viewFullImage('${idJs}')">${imgTag}${this._mangaLayerHtml(tweet)}</div>`;
    },

    _findMangaTweet(pred) {
        const t = this._ensureData();
        for (const list of [t.npcTweets, t.tweets]) {
            const tw = (list || []).find(x => x && x.image && x.image.manga && pred(x));
            if (tw) return tw;
        }
        return null;
    },

    // 全屏看图：漫画推文 → 带叠字的整页；不是漫画 → ''（调用方照旧）
    _mangaFullHtml(illustId, url) {
        const tw = this._findMangaTweet(x => x.image.generatedImageId === illustId);
        if (!tw) return '';
        const r = this._mangaRatio(tw.image.manga);
        return `<div class="tw-manga-full" style="aspect-ratio:${r.w} / ${r.h};--mg-w:${r.w};--mg-h:${r.h}"><img src="${url}" class="tw-manga-full-img" alt="">${this._mangaLayerHtml(tw)}</div>`;
    },

    // 「プロンプト」面板多一行：版式／画风／人次
    _mangaPromptRows(gp) {
        const m = gp && gp.manga;
        if (!m) return [];
        const parts = [`${m.layout} / ${m.style}`, (m.slots || []).join(' ')];
        if (m.overflow && m.overflow.length) parts.push('+' + m.overflow.join(' '));
        return [[I18n.t('tw.img_prompt_manga', '漫画'), parts.filter(Boolean).join(' · ')]];
    },

    // 「訳」：日文／中文切换。卡片和全屏是同一个开关
    _toggleMangaTl(tweetId) {
        const id = String(tweetId);
        if (this._mangaTlOn.has(id)) this._mangaTlOn.delete(id); else this._mangaTlOn.add(id);
        const tw = this._findMangaTweet(x => String(x.id) === id);
        if (!tw || typeof document === 'undefined') return;
        const on = this._mangaTlOn.has(id);
        const html = this._mangaOverlayHtml(tw.image.manga, tw.image.manga.style || 'color', on);
        document.querySelectorAll('.tw-manga-layer').forEach(el => { if (el.dataset.tweetId === id) el.innerHTML = html; });
        document.querySelectorAll('.tw-manga-tl-btn').forEach(el => { if (el.dataset.tweetId === id) el.classList.toggle('is-on', on); });
    },
});
