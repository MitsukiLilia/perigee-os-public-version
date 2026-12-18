// cn-image.js — Lofter／微博 画手（fan_artist）配图（v2.312.0）。
// 写帖的模型顺手写 IMAGE_CHARS / IMAGE_BRIEF / IMAGE_TAGS 三行隐藏字段，这里负责：提示词部件、解析、生图、图框、清理。
// lofter.js / weibo.js 只调用这里。platform 取 'lofter' | 'weibo'，同时就是生图的 moduleKey。
// 依赖 twitter-spaces.js（_promptFromDirectTags / _buildImagePrompt / _artStylePool）、pixiv-illust.js、illust-gallery.js，都在运行时才用到。
const CnImage = {
    KEEP_LIMIT: 60,        // 每个平台最多留多少张图（点赞、收藏、稍后再看、自己评论过的不计入）
    SIZE: '768x1024',
    _busy: new Set(),      // 排队或生成中的帖 id（只在内存）
    _missing: new Set(),   // 存档里有 id、图库里却没有图的 illustId（只在内存）
    _queue: Promise.resolve(),
    _loadScheduled: false,

    // ===== 开关 =====
    enabled(platform) {
        if (typeof PixivIllust === 'undefined' || typeof Twitter === 'undefined') return false;
        if ((AppState.data.imageGenModules || {})[platform] !== true) return false;
        const config = (PixivIllust.resolveModuleConfig(platform) || {}).config;
        return !!(config && config.key && config.provider);
    },

    // ===== 提示词 =====
    // 没启用、或这批没有画手 → null（调用方什么都不加）
    promptParts(platform, npcs) {
        if (!(npcs || []).some(n => n && n.type === 'fan_artist') || !this.enabled(platform)) return null;
        const fixed = PixivIllust.getStoredCharTags().map(c => c.name);
        const fixedRule = fixed.length
            ? `\n- 固定外貌的角色（${fixed.join('、')}）：IMAGE_CHARS 和 [CHARn|名字] 都照这个写法写名字，不用昵称。[CHARn|名字] 那段里不写 1girl/1boy、发色、瞳色等基本外貌（会自动补上，发型有变化才写），[SCENE] 开头的总人数照常写。穿平时的衣服写 default_outfit，IMAGE_BRIEF 里也只写「穿平时的衣服」；剧情或场面需要别的衣服时写具体的服装 tag，不和 default_outfit 混用`
            : '';
        return {
            iron: '只有 IMAGE_TAGS 这一行用英文 tag，写完这行马上回到简体中文和中文标点；IMAGE_CHARS 和 [CHARn|名字] 里的角色名照设定原文写，不翻译。',
            format: `以下三行只有 type=fan_artist 的原创帖写；其他作者和转发帖没有这三行，从 CONTENT 直接写下一个字段，评论里也不编造图的具体画面。
IMAGE_CHARS: [图里画了谁，用作品设定里的名字，以「、」分隔；没有人物写 NONE]
IMAGE_BRIEF: [这张图画的是什么，2-3 句中文：地点看上去什么样、人物的朝向和视线、姿势和手上的动作（有接触就写清谁碰谁的哪里）、穿着。让没看过正文的人也能照着画]
IMAGE_TAGS: （把上面的 IMAGE_BRIEF 按「配图 tag 的写法」写成一行英文 Danbooru tag，直接以 [SCENE] 开头，外面不再套括号）`,
            rules: `【配图 tag 的写法】（只用于 IMAGE_TAGS）
例：[SCENE] 1girl, 1boy, cowboy shot, indoors, living room, large window, starry sky [CHAR1|A] sitting, from side, facing another, teasing smile, pajamas, source#hand on another's head [CHAR2|B] sitting, from side, blush, surprised, pajamas, target#hand on another's head
- 一行写完：[SCENE] 人数（1girl / 1boy, 1girl / 2boys 等）、构图、地点和背景、光线氛围；然后每人一段 [CHAR1|名字] 姿势、朝向和视线、表情、动作、穿着。只有一个人也写 [CHAR1|名字]，没有人物就只写 [SCENE] 这一段。标记后面不加冒号（写 [SCENE] 1girl，不写 [SCENE]: 1girl）。每段 40 个词以内，不写画质 tag 和负面词
- 地点写看得见的东西，不写地名
- 并排、背靠背写在 [SCENE]；各自的朝向和视线写在自己那段，面对面时加 from side 或 profile。不是看镜头的画面，不用 looking at viewer、reaching towards viewer、outstretched hand
- 两人之间的动作用同一个 tag 成对写：主动的一方 source#tag，被动的一方 target#tag，互相的两边都写 mutual#tag。主动方那段不写对方的外貌
- 没有固定外貌的人物，在段首写 1girl 或 1boy，再写发色、瞳色等外貌。背景里的人群写进 [SCENE] 的 crowd，不单独分段
- 图是全年龄的，公开平台能正常发出来的尺度
- 一张图只画一个画面，不拼图、不分格，图上没有文字和对话框
- 画手每帖只有这 1 张图：正文和评论不提 P2、多图、条漫、图上的台词。正文像真人发图时随手写的一两句，不把画面内容再讲一遍${fixedRule}`
        };
    },

    // ===== 解析 =====
    // 认全角冒号和 **加粗**；IMAGE_TAGS 被拆成几行时，把后面以 [SCENE]/[CHARn] 开头的行接回来。
    // brief 和 tags 都没有就画不了 → null
    parse(block) {
        const none = v => !v || /^(NONE|无|無|なし|無し)$/i.test(v);
        const field = (key, tail = '') => {
            const m = String(block || '').match(new RegExp('^[ \\t]*\\**[ \\t]*' + key + '[ \\t]*\\**[ \\t]*[:：][ \\t]*\\**[ \\t]*(.*' + tail + ')$', 'im'));
            return m ? m[1].replace(/\s*\n\s*/g, ' ').replace(/\*{2,}\s*$/, '').trim() : '';
        };
        const unwrap = s => s.replace(/^\[\s*([^\[\]]*?)\s*\]$/, '$1');
        const chars = unwrap(field('IMAGE_CHARS')).split(/[、,，\/／]/).map(x => x.trim()).filter(x => !none(x)).slice(0, 6);
        const brief = unwrap(field('IMAGE_BRIEF'));
        const tags = this._cleanTags(field('IMAGE_TAGS', '(?:\\n[ \\t]*\\[(?:SCENE|CHAR\\d).*)*'));
        const out = {};
        if (chars.length) out.chars = chars;
        if (!none(brief)) out.brief = brief.slice(0, 400);
        if (!none(tags)) out.tags = tags.slice(0, 800);
        return out.brief || out.tags ? out : null;
    },
    // 外面多套的一层括号剥掉、末尾配不上对的 ] 去掉；[SCENE] 自己的括号不动
    _cleanTags(raw) {
        let s = String(raw || '').trim().replace(/^（([\s\S]*)）$/, '$1').trim().replace(/^\[\s*(?=\[)/, '');
        const count = ch => s.split(ch).length - 1;
        while (s.endsWith(']') && count(']') > count('[')) s = s.slice(0, -1).trim();
        return s.replace(/^\[([^\[\]]*)\]$/, (m, inner) => (/^(SCENE|CHAR\d*)/i.test(inner) ? m : inner.trim()));
    },
    // 只有启用了的平台、画手的原创帖才存 image
    imageFor(platform, npc, block, isRepost) {
        if (isRepost || !npc || npc.type !== 'fan_artist' || !this.enabled(platform)) return null;
        return this.parse(block);
    },

    // ===== 数据 =====
    _items(platform) {
        const d = AppState.data;
        return (platform === 'lofter' ? d.lofterData && d.lofterData.articles : d.weiboData && d.weiboData.posts) || [];
    },
    _find(platform, id) {
        return this._items(platform).find(x => x && x.id === id) || null;
    },
    // 图已经画出来时的画面说明（给评论提示词用），否则空串
    briefOf(item) {
        const im = item && item.image;
        return (im && im.generatedImageId && im.brief) || '';
    },

    // ===== 画风 =====
    // 名册两个平台共用，记在 npc.artStyleId 上，同一位画手两边画风一致
    styleFor(npc) {
        const pool = Twitter._artStylePool();
        if (!npc || !pool.length) return undefined;
        const kept = pool.find(s => s.id === npc.artStyleId);
        if (kept) return kept;
        const key = String(npc.id || '');
        let x = 0;
        for (let i = 0; i < key.length; i++) x = (x * 31 + key.charCodeAt(i)) >>> 0;
        const picked = pool[x % pool.length];
        npc.artStyleId = picked.id;
        return picked;
    },

    // ===== 生成 =====
    // 给新入库的帖配图。同步段就把 id 登记进 _busy，调用方随后渲染时图框已是「生成中」；不用 await
    generate(platform, items) {
        if (!this.enabled(platform)) return Promise.resolve();
        const ids = (items || [])
            .filter(x => x && x.image && (x.image.tags || x.image.brief) && !x.image.generatedImageId && !x.image.pruned && !this._busy.has(x.id))
            .map(x => x.id);
        return ids.length ? this._enqueue(platform, ids) : Promise.resolve();
    },
    // 图框上「点一下重画」：只画这一张
    redraw(platform, id) {
        return Utils.withLock(`cn-image-${platform}-${id}`, async () => {
            const item = this._find(platform, id);
            if (!item || !item.image || !this.enabled(platform) || this._busy.has(id)) return;
            const p = this._enqueue(platform, [id]);
            this.refresh(platform, id);
            await p;
        });
    },
    // 全部排成一队一张一张画；一批结束后失败的汇总提示一次
    _enqueue(platform, ids) {
        ids.forEach(id => this._busy.add(id));
        this._queue = this._queue.then(async () => {
            let fail = 0;
            for (const id of ids) {
                try {
                    if ((await this._draw(platform, id)) === false) fail++;
                } catch (e) {
                    fail++;
                    console.error('[CnImage] draw failed:', platform, id, e);
                } finally {
                    this._busy.delete(id);
                    this.refresh(platform, id);
                }
            }
            if (fail > 0) Utils.showToast(I18n.t('cn_img.batch_fail', { n: fail }));
        }).catch(e => console.error('[CnImage] batch failed:', e));
        return this._queue;
    },
    // true＝画好了；false＝没画成；null＝不用画（帖子没了、开关中途关了）
    async _draw(platform, id) {
        let item = this._find(platform, id);
        if (!item || !item.image || !this.enabled(platform)) return null;
        const { tags, chars, brief } = item.image;
        const prompt = (tags && Twitter._promptFromDirectTags(tags, chars))
            || (brief && await Twitter._buildImagePrompt(item.content, '', { chars, brief }))
            || null;
        if (!prompt) return false;
        // 没有人物的图只有 [SCENE] 一段，parseTagPromptOutput 会原样留着标记，这里去掉
        const positive = String(prompt.positive || '').replace(/\[SCENE\]\s*[:：]?\s*/gi, '').trim();

        const npcId = platform === 'lofter' ? item.authorNpcId : item.npcId;
        const style = this.styleFor(((AppState.data.weiboData || {}).fanFriends || []).find(f => f.id === npcId));
        const blobs = await PixivIllust.dispatchGenerate({
            positivePrompt: positive, negativePrompt: prompt.negative || '', size: this.SIZE, count: 1,
            config: PixivIllust.resolveModuleConfig(platform).config, charCaptions: prompt.charCaptions,
            moduleKey: platform, styleOverride: style ? style.prompt : undefined
        });
        if (!this._find(platform, id)) return null;   // 生成途中帖子被删
        if (!blobs || !blobs.length) return false;

        const illustId = 'cn_illust_' + Date.now() + '_' + Math.random().toString(36).slice(2, 11);
        await IllustGallery.save(illustId, blobs[0]);
        item = this._find(platform, id);
        if (!item || !item.image) {
            this._removeBlob(illustId);
            return null;
        }
        this._removeBlob(item.image.generatedImageId);
        item.image.generatedImageId = illustId;
        item.image.genPrompt = { scene: positive, chars: prompt.charCaptions || [], style: style ? (style.name || '') : '', source: prompt.source || 'translated' };
        delete item.image.pruned;
        Utils.saveData();
        this.prune(platform);
        return true;
    },

    // ===== 清理 =====
    _removeBlob(illustId) {
        if (illustId) Promise.resolve(IllustGallery.remove(illustId)).catch(() => {});
    },
    // 删帖时连图一起删
    removeFor(item) {
        if (item && item.image) this._removeBlob(item.image.generatedImageId);
    },
    _isKept(platform, item) {
        const d = (platform === 'lofter' ? AppState.data.lofterData : AppState.data.weiboData) || {};
        const has = k => (d[k] || []).includes(item.id);
        return platform === 'lofter'
            ? has('myLikedArticleIds') || has('myFavoritedArticleIds') || has('myReadLaterArticleIds') || (item.commentsList || []).some(c => c && c.from === 'me')
            : has('myLikedPostIds') || (item.replies || []).some(r => r && r.isMine);
    },
    // 只删图、帖子留着。按图的生成时间（id 里的时间戳）排：旧帖重画后算新图，不会马上又被清掉
    prune(platform) {
        const at = x => parseInt(x.image.generatedImageId.split('_')[2], 10) || 0;
        const extra = this._items(platform)
            .filter(x => x && x.image && x.image.generatedImageId && !this._isKept(platform, x))
            .sort((a, b) => at(b) - at(a))
            .slice(this.KEEP_LIMIT);
        if (!extra.length) return;
        extra.forEach(x => {
            this._removeBlob(x.image.generatedImageId);
            delete x.image.generatedImageId;
            x.image.pruned = true;
        });
        Utils.saveData();
        extra.forEach(x => this.refresh(platform, x.id));
    },

    // ===== 图框 =====
    // none＝没有 image；ready＝有图；plain＝开关关着又没图（普通色块）；busy＝生成中；pruned＝已清理；failed＝没画成
    state(platform, item) {
        const im = item && item.image;
        if (!im) return 'none';
        if (im.generatedImageId && !this._missing.has(im.generatedImageId)) return 'ready';
        if (!this.enabled(platform)) return 'plain';
        if (this._busy.has(item.id)) return 'busy';
        return im.pruned ? 'pruned' : 'failed';
    },
    _frameClass(platform, view, st) {
        const p = platform === 'lofter' ? 'lof' : 'wb';
        return `${p}-cn-frame ${p}-cn-${view} is-${st}`;
    },
    _frameInner(view, item, st) {
        if (st === 'ready') return this.imgHtml(item.image, 'cn-img');
        if (view === 'thumb' || st === 'plain') return '';   // 缩略图太小，不放字
        const text = st === 'busy' ? I18n.t('cn_img.busy', '配图生成中')
            : st === 'pruned' ? I18n.t('cn_img.pruned', '旧图已清理，点一下重画')
            : I18n.t('cn_img.failed', '点一下重画');
        return `<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg><span class="cn-img-note">${Utils.escapeHtml(text)}</span>`;
    },
    // view：lofter 'card' | 'thumb' | 'detail'，weibo 'post'。没有 image、或该显示普通色块时返回空串，由调用方走原来的模板。
    // 输出不带换行（微博详情正文是 pre-wrap）
    frameHtml(platform, item, view, bg) {
        const st = this.state(platform, item);
        if (st === 'none' || st === 'plain') return '';
        return `<div class="${this._frameClass(platform, view, st)}" data-cn-frame="${Utils.escapeHtml(item.id)}" data-cn-platform="${platform}" data-cn-view="${view}"${bg ? ` style="--cn-bg:${bg}"` : ''} onclick="CnImage.onFrame(event, this)">${this._frameInner(view, item, st)}</div>`;
    },
    // 同一条帖在页面上的所有图框原地换状态
    refresh(platform, id) {
        const item = this._find(platform, id);
        if (!item || !item.image) return;
        const st = this.state(platform, item);
        [...document.querySelectorAll('[data-cn-frame]')]
            .filter(el => el.dataset.cnFrame === id && el.dataset.cnPlatform === platform)
            .forEach(el => {
                el.className = this._frameClass(platform, el.dataset.cnView, st);
                el.innerHTML = this._frameInner(el.dataset.cnView, item, st);
            });
    },
    onFrame(event, el) {
        const { cnFrame: id, cnPlatform: platform, cnView: view } = el.dataset;
        const item = this._find(platform, id);
        const st = this.state(platform, item);
        // 缩略图、Lofter 卡片上的真图、生成中、普通色块：交给外层进详情
        if (view === 'thumb' || st === 'none' || st === 'plain' || st === 'busy' || (view === 'card' && st === 'ready')) return;
        event.stopPropagation();
        if (st === 'ready') return this.view(item.image.generatedImageId);
        return this.redraw(platform, id);
    },

    // 只输出没有 src 的 <img>，下一帧统一取地址（两边渲染入口很多，不必逐个补加载调用）
    imgHtml(image, cls) {
        this._scheduleLoad();
        return `<img class="${cls || ''}" data-cn-illust-id="${Utils.escapeHtml(image.generatedImageId)}" alt="${Utils.escapeHtml(image.brief || '')}">`;
    },
    _scheduleLoad() {
        if (this._loadScheduled) return;
        this._loadScheduled = true;
        requestAnimationFrame(() => { this._loadScheduled = false; this._loadImages(); });
    },
    async _loadImages() {
        const byId = new Map();
        document.querySelectorAll('img[data-cn-illust-id]').forEach(img => {
            if (img.getAttribute('src')) return;
            const id = img.dataset.cnIllustId;
            byId.set(id, (byId.get(id) || []).concat(img));
        });
        await Promise.all([...byId].map(async ([id, imgs]) => {
            try {
                const url = await IllustGallery.getUrl(id);
                if (url) return imgs.forEach(img => { img.src = url; });
                // 图库里没有（比如只导入了存档）→ 图框换回占位，可以点重画
                this._missing.add(id);
                const owner = this._ownerOf(id);
                if (owner) this.refresh(owner.platform, owner.item.id);
            } catch (e) {
                console.error('[CnImage] load failed:', id, e);
            }
        }));
    },
    _ownerOf(illustId) {
        for (const platform of ['lofter', 'weibo']) {
            const item = this._items(platform).find(x => x && x.image && x.image.generatedImageId === illustId);
            if (item) return { platform, item };
        }
        return null;
    },

    // ===== 全屏 =====（样式沿用推特的 .tw-fullimg*）
    async view(illustId) {
        const url = await IllustGallery.getUrl(illustId);
        if (!url) return;
        const owner = this._ownerOf(illustId);
        const image = owner ? owner.item.image : {};
        const gp = image.genPrompt;
        const esc = s => Utils.escapeHtml(s);
        const rows = gp ? [
            [I18n.t('cn_img.prompt_style', '画风'), gp.style],
            [I18n.t('cn_img.prompt_scene', '画面'), gp.scene],
            ...(gp.chars || []).map((c, i) => [I18n.t('cn_img.prompt_char', '人物') + ' ' + (i + 1), c])
        ].filter(r => r[1]) : [];
        const promptHtml = rows.length
            ? `<button type="button" class="tw-fullimg-prompt-btn">${esc(I18n.t('cn_img.prompt_btn', '提示词'))}</button><div class="tw-fullimg-prompt" hidden>${rows.map(r => `<div class="tw-fullimg-prompt-row"><span class="tw-fullimg-prompt-label">${esc(r[0])}</span>${esc(r[1])}</div>`).join('')}</div>`
            : '';
        const overlay = document.createElement('div');
        overlay.className = 'tw-fullimg-overlay';
        overlay.innerHTML = `<img src="${url}" class="tw-fullimg" alt="${esc(image.brief || '')}">${promptHtml}`;
        overlay.onclick = () => overlay.remove();
        const btn = overlay.querySelector('.tw-fullimg-prompt-btn');
        const panel = overlay.querySelector('.tw-fullimg-prompt');
        if (btn && panel) {
            btn.onclick = e => { e.stopPropagation(); panel.hidden = !panel.hidden; };
            panel.onclick = e => e.stopPropagation();
        }
        document.body.appendChild(overlay);
    }
};
