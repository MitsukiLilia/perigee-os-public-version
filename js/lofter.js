// Lofter 模块（中文同人圈创作主战场、v2.73.0）
// 共用 weiboData.fanFriends 池 + 每个 NPC 加 lofter:{} 子字段
// 参考 pixiv-novel.js 的长篇 / 短篇生成模式（不复制 pixiv 字面量）
// 沉浸感铁律：零管理 UI、用户不能发文（+ 按钮 toast 占位）

const Lofter = {
    // ========== State ==========
    currentTab: 'home',            // 'home' | 'follow' | 'me'
    _homeSubTab: 'discover',       // 'discover' | 'plaza'
    _followSubTab: 'following',    // 'following' | 'subscribed'
    _categoryChip: 'recommend',    // 'recommend' | 'serial' | 'audio'(toast) | 'video'(toast) | 'store'(toast)

    // ========== 内部锁（in-flight guard）==========
    _genLock: null,                // 短文批量生成锁
    _chapterLock: null,            // 长篇章节生成锁
    _searchResults: null,          // 搜索结果池（不污染 articles）

    // ========== 4 类活跃 NPC type（其他 3 类静默过滤）==========
    LOFTER_ACTIVE_TYPES: ['fan_writer', 'fan_artist', 'cp_fan', 'info_station'],
    INFO_STATION_PICK_RATE: 0.4,   // v2.305.0 不指定文章类型时、情报站入选的概率

    // ========== v2.171.0 长篇品质（月读机制并入）==========
    FULL_TEXT_WINDOW: 5,   // 长篇滑窗：最近 N 章全文、更早给摘要（原 3、对齐月读 5）

    // 女性向写作立场（逐字搬自月读、注入长篇章节 prompt）。提大方向、不写具体例子，避免路径固化。
    _NARRATIVE_STANCE: `【写作立场 · 女性向长篇】
读者是女性，叙事服务于女性的情感体验与代入。把握以下基调（这是底层立场，不是要逐条点名照搬的清单）：
· 女性角色拥有完整的主体性、专业能力与判断力——她们的身份、职业与选择是叙事理所当然的前提，无需被质疑或"解释为何合理"。
· 叙事声音站在理解人物的位置，而非默认审视、怀疑女性。戏剧张力来自真实的处境、关系与抉择，不靠贬低、矮化或否定女性来制造冲突。
· 让人物依其自身逻辑行动，避免套用刻板的性别模板。
· 写出人物的深度与弧光——角色不止于单一标签或表面行为，挖掘其动机、内心、成长轨迹与过去；即便配角或反派，言行也应有可追溯的心理成因，让人物随剧情立体、可信、流动。
· 尊重而不弱化女性，但也不流于说教或性别对立——魅力来自人物本身的鲜活与故事的可信。
若本作基于既有原作（可从角色与世界设定辨识）：让原作人物保持其核心性格、关系与行事逻辑，他们在新剧情中的言行与走向要符合原作、合理可信，不为情节需要而扭曲人物（OOC）；若为原创设定，则依世界观自身的内在逻辑塑造人物。`,

    // ========== v2.82.0 短文「文章类型」预设（compose 二级菜单用、用户显式选形态）==========
    // preferType: 倾向挑的 NPC type（联动、有货优先、没货 fallback 全池）
    // baseType:   解析后强制覆盖 article.type（short / meta）
    // label/desc: 注入短文 prompt 的中文形态指令（lofter 中文圈、不走 i18n；UI 显示名走 i18n atype_*）
    LOFTER_ARTICLE_TYPES: [
        { id: 'random',   preferType: null,           baseType: null,    label: '随机',          desc: '' },
        { id: 'drabble',  preferType: 'fan_writer',   baseType: 'short', label: '同人短打',      desc: '一个剧情 / 日常小切片：有画面、有情绪、有具体场景对白、200-600 字。是"故事片段"不是感想。' },
        { id: 'analysis', preferType: 'fan_writer',   baseType: 'meta',  label: '角色分析 / 解读', desc: '对角色性格 / 关系动力 / 行为动机的深度解读：有观点有论据、引原作细节佐证。是"分析评论"不是写剧情。' },
        { id: 'note',     preferType: 'fan_writer',   baseType: 'meta',  label: '创作 note / 碎碎念', desc: '创作者随手碎碎念：拖稿心虚 / 卡文焦虑 / 灵感暴击 / 改三遍开头 / 摸鱼日记 / 收到糖。活人感、可以很短很丧。' },
        { id: 'sugar',    preferType: 'cp_fan',       baseType: 'short', label: '抠糖 / 安利',   desc: '逐句抠 CP 糖点 / 安利新粮 / 整理粮单 / 接力安利。激动但不像营销号、句子里有真情实感。' },
        { id: 'lore',     preferType: 'info_station', baseType: 'meta',  label: '设定考据 / 情报', desc: '客观陈述官方设定 / 情报整理 / 设定考据 / 杂志摘要。冷静陈述、不掺个人情绪、不写剧情。' }
    ],

    // ========== 初始化 ==========

    init() {
        this._ensureDataSchema();
        this._ensureWritingStyleDefaults();   // v2.171.0 文风库补种/月读搬运
        this._migrateExistingNpcs();
        this.applyDarkMode();
        this.bindEvents();
        this.render();
        // 首次进入 / articles 太少 → 自动 seed 一波（in-flight guard 防并发）
        // v2.306.1 不再进 Lofter 就自动开合集（她定：开合集走发布弹窗里的手动入口）
        setTimeout(() => this._maybeSeedFirstTime(), 200);
    },

    // 首次种子：articles < 5 时自动调一次 batch 生成 15 篇短文
    async _maybeSeedFirstTime() {
        const ld = AppState.data.lofterData;
        if (!ld) return;
        if ((ld.articles || []).length >= 5) return;     // 已有内容跳过
        if (this._genLock) return;                        // 正在生成跳过

        // NPC 池为空检查（避免无声失败）
        const npcs = this._pickLofterNpcs(15);
        if (npcs.length === 0) {
            // 静默跳过、不弹 toast 打扰首次进入用户（NPC 池要先在微博建立）
            console.log('[Lofter] first-time seed skipped: NPC pool empty');
            return;
        }

        Utils.showToast(I18n.t('lofter.toast_first_time_seeding', '正在加载首批 lofter 内容、请稍等 10-20 秒...'), 8000);
        const articles = await this._generateLofterShorts(15);
        if (articles.length > 0) {
            Utils.showToast(I18n.t('lofter.toast_seed_done', { n: articles.length }), 3000);
            if (this.currentTab === 'home') this.renderHome();
        }
    },

    // 手动刷新（顶 bar 按钮触发）：追加 6 篇短文
    async refreshDiscover() {
        if (this._genLock) {
            Utils.showToast(I18n.t('lofter.toast_gen_in_progress', '正在生成中、请稍候'));
            return;
        }
        const before = (AppState.data.lofterData?.articles || []).length;
        Utils.showToast(I18n.t('lofter.toast_refreshing', '加载中...'), 4000);
        // v2.144.0 刷新防呆：先拿 Promise（_generateLofterShorts 同步段已 set _genLock）再 renderTopBar，
        // 让刷新键立刻置灰转圈；按钮忙态是 _genLock 的纯派生、不引第二状态。
        const p = this._generateLofterShorts(6);
        this.renderTopBar();
        try {
            const articles = await p;
            if (articles.length > 0) {
                const after = (AppState.data.lofterData?.articles || []).length;
                Utils.showToast(I18n.t('lofter.toast_refresh_done', { n: after - before }), 2500);
                if (this.currentTab === 'home') this.renderHome();
            }
        } finally {
            this.renderTopBar();   // _genLock 已清、刷新键恢复可点
        }
    },

    applyDarkMode() {
        // 跟随系统全局 dark theme（沿用 [data-theme="night-sky"] selector）
        // 实际不做事、CSS 选择器已经处理
    },

    bindEvents() {
        // tab button click 已在 HTML 上 onclick 绑、这里给 dark/light 主题切换钩子（Phase 1+ 用）
    },

    // ========== 数据 schema 初始化 ==========

    _ensureDataSchema() {
        if (!AppState.data.lofterData) {
            AppState.data.lofterData = this._defaultLofterData();
            Utils.saveData();
            return;
        }
        // 字段补全（增量迁移、不动已有字段）
        const ld = AppState.data.lofterData;
        const defaults = this._defaultLofterData();
        for (const key of Object.keys(defaults)) {
            if (ld[key] === undefined) ld[key] = defaults[key];
        }
        // settings 子字段补全
        if (!ld.settings) ld.settings = defaults.settings;
        for (const sKey of Object.keys(defaults.settings)) {
            if (ld.settings[sKey] === undefined) ld.settings[sKey] = defaults.settings[sKey];
        }
        // notifications 子字段补全
        if (!ld.notifications) ld.notifications = defaults.notifications;
        for (const nKey of Object.keys(defaults.notifications)) {
            if (!Array.isArray(ld.notifications[nKey])) ld.notifications[nKey] = [];
        }
        Utils.saveData();
    },

    _defaultLofterData() {
        return {
            articles: [],
            collections: [],
            followedAuthorIds: [],
            subscribedTags: [],
            subscribedCollectionIds: [],
            myLikedArticleIds: [],
            myFavoritedArticleIds: [],
            myFootprintArticleIds: [],
            myReadLaterArticleIds: [],
            myLikedCommentIds: [],           // 评论点赞：存 `文章id:评论id`（老存档读时给空数组）
            subscribedCollectionAt: {},      // 合集订阅时间（合集 id → ts）：通知只列订阅之后的新章；老订阅没有记录时全列
            companionValues: {},
            hotTagInfo: {},
            notifications: { likes: [], comments: [], other: [] },
            settings: {
                defaultViewMode: 'grid',         // 'grid' | 'list'
                autoGenOnNewPlot: false,         // 仿 pixiv 同款独立开关
                autoGenCount: 2,                 // 1-5、剧情更新触发时生成 N 篇
                chapterLength: 'medium',         // v2.171.0 长篇每章篇幅（月读机制并入）short/medium/long
                writingStyles: this._getDefaultWritingStyles()  // v2.81.0 长篇合集文风预设（内置 5 款、lofter 独立、_ensureDataSchema 自动给老存档补全）
            }
        };
    },

    // ========== 长篇合集文风预设（v2.81.0、内置固定 5 款、仅长篇连载用）==========
    // lofter 独立一份、不复用 pixiv 字面量。rules 是真正喂进章节 prompt 的文风指令。
    // 内置不可编辑（轻量方案）；用户在 compose modal 开合集时下拉选、续章自动继承。
    _getDefaultWritingStyles() {
        return [
            {
                id: 'lof_style_tender',
                name: '细腻情感流',
                description: '治愈 / 日常向、慢火细炖',
                rules: '慢节奏推进、心理描写绵密、善用环境与细节烘托情绪、句子偏长但不拖沓、捕捉微妙的情感流动；少冲突多余韵、把日常写出温度。',
                enabled: true
            },
            {
                id: 'lof_style_knife',
                name: '刀子暴击',
                description: '虐 / be 美学、克制堆痛',
                rules: '情感浓烈但叙述克制、靠对比和留白堆积痛感而非直接煽情、关键处用短句收束、擅长遗憾 / 错位 / 不可挽回；结尾余痛悬置、不强行和解。',
                enabled: true
            },
            {
                id: 'lof_style_banter',
                name: '嘴炮欢脱',
                description: '沙雕 / 对话向、节奏明快',
                rules: '对话驱动剧情、语言活泼有网感、善用吐槽和反差萌、节奏明快多用短句、角色互动鲜活有梗；轻松但不油腻、笑点自然不硬凹。',
                enabled: true
            },
            {
                id: 'lof_style_drama',
                name: '沉浸正剧',
                description: '剧情向、情节紧凑',
                rules: '情节逻辑优先、描写精炼有力、少抒情多推进、对话承担信息量、结构严谨层次分明；张力靠处境和抉择撑起、不靠内心独白注水。',
                enabled: true
            },
            {
                id: 'lof_style_lyric',
                name: '文艺意识流',
                description: '诗意向、意象丰富',
                rules: '意象密集、叙事可跳跃、多用通感与比喻、重视语言韵律和氛围营造、心理与外景交融；情绪先于情节、允许留白和未尽之语。',
                enabled: true
            },
            // ===== v2.171.0 月读文风并入（固定 id；老存档由 _ensureWritingStyleDefaults 补种）=====
            { id: 'lof_style_yq',       name: '细腻言情',   description: '情绪流、心理与感官描写为主、慢节奏', enabled: true,
              rules: '以细腻的笔触铺陈人物的内心活动与情感流动，重视心理描写和感官细节。节奏舒缓，给情绪留出呼吸的空间，让关系的推进藏在细节里，而非直白交代。多用具体场景承载情绪，少用抽象议论。' },
            { id: 'lof_style_shuang',   name: '爽文快节奏', description: '强钩子、推进快、爽点密集', enabled: true,
              rules: '情节驱动，节奏明快，每一段都往前推进剧情。开篇即抛出钩子，冲突来得快、解决得利落，及时给到爽点与正反馈。对话简洁有力，少铺垫多动作，避免冗长环境描写拖慢节奏。章节结尾留悬念或翻盘，吊住读者往下读。' },
            { id: 'lof_style_gufeng',   name: '古风正剧',   description: '文白相间、群像权谋、克制内敛', enabled: true,
              rules: '语言文白相间，遣词典雅而不堆砌，符合古代背景的称谓、礼仪与器物。叙事克制内敛，情感含蓄，重在群像刻画与局势、权谋的铺陈。多用对仗、留白与意在言外的表达，冲突常藏在言语机锋与人物算计之下，少直抒胸臆。' },
            { id: 'lof_style_wenyi',    name: '文艺向',     description: '意象与留白、慢节奏、重氛围', enabled: true,
              rules: '注重意象、氛围与留白，文字讲究质感与韵律。叙事节奏缓慢，情节淡化，更在意瞬间的感受、记忆的碎片与环境的隐喻。多用通感与具象意象承载情绪，结构可松散或非线性，结尾不必给明确答案，留余韵。' },
            { id: 'lof_style_suspense', name: '悬疑暗黑',   description: '压抑氛围、反转、信息控制', enabled: true,
              rules: '营造压抑、不安的氛围，节奏张弛有度。严格控制信息释放，通过悬念、误导与伏笔牵引读者，关键真相延后揭晓并安排反转。环境与心理描写服务于紧张感，多用短句与停顿制造压迫。基调偏冷峻阴郁，但不渲染血腥猎奇，张力来自未知与人心。' },
            { id: 'lof_style_healing',  name: '日常治愈',   description: '轻松生活流、低冲突、温暖', enabled: true,
              rules: '轻松温暖的生活流叙事，低冲突、慢生活。聚焦日常的小确幸，从细节里生出暖意，每章换不同的日常。语气亲切松弛，节奏舒缓，偶有小波澜也以温和方式化解。多写人与人之间的善意与陪伴，给读者放松、被治愈的感觉。' }
        ];
    },

    // 解析用户在下拉里的选择 → 文风对象（'random'/找不到 → 随机一个 enabled）
    _resolveWritingStyle(styleChoice) {
        const styles = (AppState.data.lofterData?.settings?.writingStyles || []).filter(s => s.enabled);
        if (styles.length === 0) return null;
        if (styleChoice && styleChoice !== 'random') {
            const found = styles.find(s => s.id === styleChoice);
            if (found) return found;
        }
        return styles[Math.floor(Math.random() * styles.length)];
    },

    // 合集已保存的 writingStyleId → 文风对象（续章保持一致用、找不到返回 null 不强配）
    _resolveCollectionStyle(collection) {
        if (!collection?.writingStyleId) return null;
        const styles = AppState.data.lofterData?.settings?.writingStyles || [];
        return styles.find(s => s.id === collection.writingStyleId) || null;
    },

    // v2.305.0 内置文风改了措辞（删例词）：存档里的 rules 是整段复制进去的，只对「还等于旧默认值」的内置款换成新值
    _LEGACY_STYLE_RULES: {
        lof_style_yq: '以细腻的笔触铺陈人物的内心活动与情感流动，重视心理描写和感官细节（光线、气味、触感、神态）。节奏舒缓，给情绪留出呼吸的空间，让关系的推进通过细微的眼神、停顿、欲言又止来体现，而非直白交代。多用具体场景承载情绪，少用抽象议论。',
        lof_style_healing: '轻松温暖的生活流叙事，低冲突、慢生活。聚焦日常的小确幸——一顿饭、一场雨、一句闲谈——从细节里生出暖意。语气亲切松弛，节奏舒缓，偶有小波澜也以温和方式化解。多写人与人之间的善意与陪伴，给读者放松、被治愈的感觉。'
    },

    // v2.171.0 文风库迁移：老存档补种新增默认款 + 一次性搬运月读自定义文风（月读并入、文风全并）
    _ensureWritingStyleDefaults() {
        const ld = AppState.data.lofterData;
        if (!ld || !ld.settings) return;
        if (!Array.isArray(ld.settings.writingStyles)) ld.settings.writingStyles = [];
        const styles = ld.settings.writingStyles;
        let changed = false;
        // 1) 默认款按固定 id 补种（不覆盖用户已有同 id 款的 enabled 状态）
        this._getDefaultWritingStyles().forEach(def => {
            if (!styles.some(s => s.id === def.id)) { styles.push({ ...def }); changed = true; }
        });
        // 1b) 内置款措辞更新（v2.305.0）：只换还是旧默认值的条目
        const defs = this._getDefaultWritingStyles();
        styles.forEach(s => {
            const legacy = this._LEGACY_STYLE_RULES[s.id];
            if (!legacy || s.rules !== legacy) return;
            const def = defs.find(d => d.id === s.id);
            if (def && def.rules !== s.rules) { s.rules = def.rules; changed = true; }
        });
        // 2) 月读自定义文风一次性搬运（按 name 去重：月读内置 6 款与上面的默认款同名、自动跳过）
        if (!ld.yueduStylesMerged) {
            (AppState.data.yueduData?.settings?.writingStyles || []).forEach(s => {
                if (!s || !s.name || !s.rules) return;
                if (styles.some(x => x.name === s.name)) return;
                styles.push({ id: 'lof_style_yd_' + this._uuid(), name: s.name, description: s.description || '', rules: s.rules, enabled: s.enabled !== false });
                changed = true;
            });
            ld.yueduStylesMerged = true;
            changed = true;
        }
        if (changed) Utils.saveData();
    },

    // 文风对象 → 注入章节 prompt 的指令块（无文风返回空串）
    _styleInstructionFor(style) {
        return style && style.rules
            ? `\n【文风要求（本合集统一文风、续章保持一致）】\n${style.rules}\n`
            : '';
    },

    // v2.171.0 每章篇幅（月读机制并入）：settings.chapterLength → 篇幅描述 + 最小字数
    _chapterLengthSpec() {
        const len = AppState.data.lofterData?.settings?.chapterLength || 'medium';
        const map = {
            short:  { label: '约 800–1200 字、紧凑利落、不灌水', min: 800 },
            medium: { label: '约 1500–2500 字、铺陈与推进兼顾', min: 1500 },
            long:   { label: '约 2800–4000 字、充分展开场景、对话与心理描写', min: 2800 }
        };
        return map[len] || map.medium;
    },

    // ========== 老存档 NPC 迁移：补 lofter:{} 子字段 ==========
    // 不动 weiboData.fanFriends 现有任何字段、只追加 lofter 子字段
    _migrateExistingNpcs() {
        const wd = AppState.data.weiboData;
        if (!wd || !Array.isArray(wd.fanFriends) || wd.fanFriends.length === 0) return;

        let changed = 0;
        wd.fanFriends.forEach(npc => {
            if (npc.lofter) return; // 已迁移、跳过
            const isActive = this.LOFTER_ACTIVE_TYPES.includes(npc.type);
            // v2.73.11: 去掉死字段 favoriteCpTags / avgArticleLength / activeIPs（schema 预留但全文从未读 / 写）
            npc.lofter = {
                enabled: isActive,
                articleCount: 0,
                collectionIds: []
            };
            changed++;
        });
        if (changed > 0) {
            Utils.saveData();
            if (typeof console !== 'undefined') console.log(`[Lofter] migrated ${changed} NPCs with lofter:{} subfield`);
        }
    },

    // v2.73.11: 删 _defaultArticleLengthByType — 唯一调用点（avgArticleLength 字段）已删

    // ========== Plot Gate（剧情闸门、防止剧透）==========
    // lofter 的「读官方情报」核心：糖点挖掘 / 剧情讨论必须基于已发生剧情
    // 不复用 _getMerchGate（那是周边闸门）、lofter 自己一套
    _getPlotGate() {
        const plots = AppState.data.broadcast?.plotProgress || [];
        const officialInfo = AppState.data.broadcast?.officialInfo || [];
        if (plots.length === 0) {
            return {
                hasPlot: false,
                latestPlot: null,
                latestNum: 0,
                recentPlotsText: '',
                officialInfoCount: officialInfo.length,
                promptGateText: `\n【剧情进度铁律 — 最高优先级、严守】
当前世界观**尚未填入任何剧情节点**（剧情节点数 = 0）。

✗ 严禁讨论 / 分析 / 预告 / 推测**任何**剧情、严禁写"ep1 预告""下集预告""据说后面有 XX"
✗ 严禁编造主角 / 配角的剧情进展、严禁说"主角刚经历 XX"
✗ 严禁引用"官方剧透""制作组放话""声优透露"等捏造的未来信息

✓ 围绕 worldSetting / cp 设定写日常、角色短打、设定考据等**非剧情向**内容
✓ 衍生同人剧情可以写、但必须明确标"if 线 / paro / 二创"、不当成正剧
`
            };
        }
        const latestNum = plots.length;
        const recent = plots.slice(-3);
        return {
            hasPlot: true,
            latestPlot: plots[plots.length - 1],
            latestNum,
            recentPlotsText: recent.map((p, i) => `Event ${plots.length - recent.length + i + 1}: 【${p.title}】${p.content}`).join('\n\n'),
            officialInfoCount: officialInfo.length,
            promptGateText: `\n【剧情进度铁律 — 最高优先级、严守】
当前世界观已发生的剧情节点**总数 = ${latestNum} 条**。最新已发生剧情 = 上方【世界观】里「剧情与情报时间线」的最后一条已播出节点（节点 ${latestNum}）。

**严禁的行为**（粉丝看到会破防 / 显得不真实 / 像 AI 幻觉）：
✗ 讨论 / 分析 / 预告 / 推测剧情节点 ${latestNum + 1} 或之后的内容（**这些节点不存在**）
✗ 写"ep${latestNum + 1} 预告""下集预告""下集会有 XX""据说后面..."等任何未发生的剧情
✗ 编造"剧情新进展""新角色登场""主角发生 XX 事"等不在上方时间线里的内容
✗ 引用"官方剧透""制作组放话""声优透露"等捏造的未来信息
✗ 写"刚看完最新一集就...."暗示比节点 ${latestNum} 更新的内容

**允许的行为**：
✓ 讨论 / 分析 / 抠糖最新剧情（节点 ${latestNum}）及之前的内容
✓ 角色性格 / CP 关系基于已发生剧情的解读
✓ 设定考据（基于 worldSetting / officialInfo）
✓ 日常、角色短打等**非剧情向**内容
✓ 衍生同人剧情（明确标"if 线 / paro / 二创"、不当成正剧推测）

宁可写日常和短打，也不要编造未发生剧情。
`
        };
    },

    // ========== Worldcontext ==========
    // v2.80.0: 改吃全站标准 Forum.getWorldContext()（含【绑定世界书全 entries】+【完整剧情时间线含早期压缩总结】+【官方情报全文含分类标签/NPC 归属/发布节点】）
    // —— 根治 NPC OOC。旧版 lofter 私有缩水版只给 worldSetting 纯文本 + CP、世界书与官方情报内容全丢、剧情只取最近 3 条、模型缺料必然 OOC。
    // 末尾补回 lofter 专属 CP / 作品信息（Forum context 不含）。
    _getWorldContext() {
        let context = '';

        if (typeof Forum !== 'undefined' && Forum.getWorldContext) {
            context = Forum.getWorldContext({ audience: 'magazine' }) || '';   // v2.305.0 中性口径：不带论坛规则和「请生成讨论」，世界书/剧情/官方情报照旧
        } else if (AppState.data.broadcast?.worldSetting) {
            // fallback：Forum 不可用时退回原作世界观纯文本
            context += `【原作世界观】\n${AppState.data.broadcast.worldSetting}\n\n`;
        }

        const cp = AppState.data.broadcast?.cpSettings || {};
        if (cp.productionName) {
            context += `【主要作品】《${cp.productionName}》\n`;
        }
        if (cp.cpCharA && cp.cpCharB) {
            const nick = cp.cpNickname ? `（${cp.cpNickname}）` : '';
            context += `【主要 CP】${cp.cpCharA} × ${cp.cpCharB}${nick}\n`;
        }
        return context;
    },

    // ===== v2.170.0 per-collection 世界观（月读 _buildBookContext 机制并入）=====
    // worldMode 'main'（含 undefined、老合集）：全站 Forum 上下文 + 可选加选世界书（综漫同场）
    // worldMode 'other'：只用合集绑定的世界书 + 合集自带 CP，不带主世界剧情/官方情报
    _worldBookEntriesText(wbs) {
        return wbs.map(wb => {
            const entries = (wb.entries || []).filter(e => e.enabled !== false)
                .map(e => `[${e.title}] ${e.content}`).join('\n');
            return `【世界书「${wb.name}」】\n${entries}`;
        }).join('\n\n');
    },

    _collectionCPText(cp) {
        if (!cp) return '';
        if (cp.mode === 'pair' && cp.male && cp.female) {
            return `【CP设定】本合集固定 CP：${cp.male} × ${cp.female}。不得拆对、不得改配。`;
        }
        if (cp.mode === 'allOC') return '【CP设定】全员原创角色、无原著人物。';
        if (cp.mode === 'none') return '【CP设定】无指定 CP、按剧情自然发展、不强行配对。';
        return '';
    },

    _getCollectionWorldContext(collection) {
        if (!collection || collection.worldMode !== 'other') {
            let ctx = this._getWorldContext();
            const extraIds = collection?.worldBookIds || [];
            if (extraIds.length) {
                const activeIds = new Set((typeof Utils !== 'undefined' && Utils.getActiveWorldBookIds) ? (Utils.getActiveWorldBookIds() || []) : []);
                const extras = (AppState.data.worldBooks || []).filter(wb => extraIds.includes(wb.id) && !activeIds.has(wb.id));
                if (extras.length) {
                    ctx += `\n\n【跨界世界书（本合集加选、与主世界同场的综漫设定）】\n${this._worldBookEntriesText(extras)}`;
                }
            }
            return ctx;
        }
        const wbs = (AppState.data.worldBooks || []).filter(wb => (collection.worldBookIds || []).includes(wb.id));
        const parts = [];
        if (wbs.length) parts.push(this._worldBookEntriesText(wbs));
        const cpText = this._collectionCPText(collection.cp);
        if (cpText) parts.push(cpText);
        return parts.join('\n\n');
    },

    // ========== _callLLM（共用微博中文圈 API override）==========
    // 不在 lofter 单独存 apiOverride、共用 weiboData.apiOverride
    // systemPrompt（v2.94.2 新增、可选）：短文路径把作者人设/世界观/规则放 system role
    //   （DS 对 system 的指令遵循显著强于 user message）；其他路径（tag/长篇/合集）不传 = null、
    //   行为完全不变（整段仍走 user message）。
    // temperature（v2.120.0 起用户可调）：读 apiOverride.temperature（中文圈 API 设置卡的滑块、
    //   与微博共用）；用户没设过则沿用保险值 1。只作用于 lofter 自身的生成路径、
    //   不影响其他板块（Weibo._callLLM 是另一个独立同名方法、各管各的）。
    async _callLLM(prompt, systemPrompt = null) {
        const override = AppState.data.weiboData?.apiOverride;
        const overrideConfig = (override?.enabled && override.apiKey && override.model)
            ? {
                enabled: true,
                baseUrl: override.baseUrl,
                apiKey: override.apiKey,
                model: override.model
            }
            : null;
        // 中文圈用户温度（设置卡可调、与微博共用 apiOverride.temperature）；未设则沿用保险值 1。
        const userTemp = override?.temperature;
        const temp = (typeof userTemp === 'number') ? userTemp : 1;
        return await Utils.callChatAPI(
            [{ role: 'user', content: prompt }],
            systemPrompt,
            overrideConfig,
            { temperature: temp }
        );
    },

    // ========== Phase 1b: 短文批量生成（核心内容引擎）==========
    // 仿微博 _buildBatchWeiboPrompt + _parseWeiboBatch、但用 ---LOF--- 分隔块
    // 哲学（v2.72.3 沉淀）：给方向不给词、活人化、避开过气营销词
    // 不复用微博 prompt 字面量（lofter 哲学不同：节奏更慢、内容更深、文/图为主）

    // v2.141.0 文手 type → 简短中文标签（compose 点名下拉 / 文手管理列表用）
    _writerTypeLabel(type) {
        const map = {
            fan_writer: I18n.t('lofter.wtype_fan_writer', '文手'),
            fan_artist: I18n.t('lofter.wtype_fan_artist', '画手'),
            cp_fan: I18n.t('lofter.wtype_cp_fan', 'CP粉'),
            info_station: I18n.t('lofter.wtype_info_station', '情报站')
        };
        return map[type] || type;
    },

    // v2.141.0 「由谁来写」下拉的 option 列表（随机 + 传入的 writer 池）
    _buildWriterOptions(writers) {
        let html = `<option value="random">${I18n.t('lofter.compose_writer_random', '随机（让系统挑）')}</option>`;
        html += writers.map(w => {
            const tags = (w.contentTags || []).slice(0, 3).join('、');
            const tail = tags ? `｜${this._escapeHtml(tags)}` : '';
            return `<option value="${w.id}">${this._escapeHtml(w.name)}｜${this._writerTypeLabel(w.type)}${tail}</option>`;
        }).join('');
        return html;
    },

    // 从共用 NPC 池挑活跃 lofter 作者
    _pickLofterNpcs(count, preferType = null) {
        const all = AppState.data.weiboData?.fanFriends || [];
        let candidates = all.filter(f =>
            f.lofter?.enabled !== false &&
            this.LOFTER_ACTIVE_TYPES.includes(f.type)
        );
        if (candidates.length === 0) return [];

        // v2.82.0 文章类型联动：倾向某 type 时、有货优先从该 type 挑、没货 fallback 全池
        if (preferType) {
            const preferred = candidates.filter(f => f.type === preferType);
            if (preferred.length > 0) candidates = preferred;
        } else if (Math.random() >= this.INFO_STATION_PICK_RATE) {
            // v2.305.0 写手池小、按类型轮询时情报站几乎每次都出场 → 不指定类型时约四成概率让它入选
            const rest = candidates.filter(f => f.type !== 'info_station');
            if (rest.length > 0) candidates = rest;
        }

        // 按 type 多样性 pick（仿 _pickDiverseNpcs 同款）
        const byType = new Map();
        candidates.forEach(npc => {
            if (!byType.has(npc.type)) byType.set(npc.type, []);
            byType.get(npc.type).push(npc);
        });
        const types = [...byType.keys()].sort(() => Math.random() - 0.5);
        const picked = [];
        while (picked.length < count && types.some(t => byType.get(t).length > 0)) {
            for (const t of types) {
                if (picked.length >= count) break;
                const pool = byType.get(t);
                if (pool.length === 0) continue;
                const idx = Math.floor(Math.random() * pool.length);
                picked.push(pool.splice(idx, 1)[0]);
            }
        }
        return picked;
    },

    // 构造短文批量 prompt
    // userPrompt: 可选、用户给主题方向（compose modal textarea 输入）
    // opts.plotSummary: 剧情更新触发时，刚播出的那一话（事实行、不当用户方向）
    // opts.tagName / opts.tagTitles: tag 页补文（复用同一份提示词，只多一段「这批写在这个 tag 下」）
    _buildShortPrompt(npcs, userPrompt = null, typeInfo = null, opts = {}) {
        opts = opts || {};
        const worldCtx = this._getWorldContext();
        const plotGate = this._getPlotGate();
        const recentArticles = (AppState.data.lofterData?.articles || []).slice(0, 30);
        // v2.305.0 防剧透（发帖的人是看过已公开内容的粉丝）＋ 近期动向 ＋ 周边状态（复用微博的三态判断）
        const accessRule = (Utils.PROMPTS && Utils.PROMPTS.infoAccessRule) ? Utils.PROMPTS.infoAccessRule('sns') : '';
        const eventCtx = (typeof Utils.getEventContextPrompt === 'function') ? (Utils.getEventContextPrompt(5) || '') : '';
        const merchGate = (typeof Weibo !== 'undefined' && Weibo._getMerchGate) ? (Weibo._getMerchGate().promptGateText || '') : '';
        const plotLine = opts.plotSummary ? `\n【刚播出的一话】${String(opts.plotSummary).slice(0, 200)}\n` : '';

        // 每个 NPC 最近发文 dedup（避免反复发同主题）
        const recentByNpc = new Map();
        recentArticles.forEach(a => {
            if (!a.authorNpcId || !a.content) return;
            if (Date.now() - (a.createdAt || 0) > 24 * 60 * 60 * 1000) return;
            const arr = recentByNpc.get(a.authorNpcId) || [];
            arr.push({ content: a.content.slice(0, 50) });
            recentByNpc.set(a.authorNpcId, arr.slice(0, 2));
        });

        const npcLines = npcs.map((n, i) => {
            const tag = `[N${i + 1}]`;
            const styleNote = n.writingStyle ? ` | 文风：${String(n.writingStyle).slice(0, 80)}` : '';
            const tagsArr = Array.isArray(n.contentTags) ? n.contentTags : [];
            const head = `${tag} ${n.name} (@${n.handle || 'user_' + i}) | type=${n.type} | 简介：${n.bio || '（无）'} | 偏好：${tagsArr.join('、') || '（无）'}${styleNote}`;
            const recent = recentByNpc.get(n.id);
            if (!recent || recent.length === 0) return head;
            return head + '\n' + recent.map(r => `    └ 最近发过：${r.content}`).join('\n');
        }).join('\n\n');

        const userPromptBlock = userPrompt
            ? `\n【用户给的主题方向（最高优先级、本次生成所有篇都按这个方向倾斜）】\n${userPrompt}\n↑ 各作者仍按自己的画像写，但主题、情绪、氛围都向这个方向靠拢。\n`
            : '';

        // v2.82.0 用户显式指定文章类型（手动单篇 compose、批量 seed 不传 = 百花齐放）
        const articleTypeBlock = (typeInfo && typeInfo.id !== 'random')
            ? `\n【用户指定文章类型（本篇必须是这个形态、优先级高于 NPC 画像默认行为）：${typeInfo.label}】\n${typeInfo.desc}\n↑ 即便被挑中的 NPC 平时偏别的方向、这一篇也要按「${typeInfo.label}」来写、TYPE 字段相应填 ${typeInfo.baseType}。\n`
            : '';

        // v2.305.0 tag 页补文：复用本提示词，只多一段 tag 要求和这个 tag 下已有的文（防撞梗）
        const tagTitles = (opts.tagTitles || []).filter(Boolean).slice(0, 8);
        const tagBlock = opts.tagName
            ? `\n【这批写在标签「${opts.tagName}」下】\n每篇内容都和这个标签有关，TAGS 里都带上「${opts.tagName}」。${tagTitles.length ? `\n这个标签下已经有的文（不要撞同一个点）：\n${tagTitles.map(t => '- ' + t).join('\n')}` : ''}\n`
            : '';

        // v2.312 画手配图：没启用、或这批没有画手时是 null，下面几处都不加东西
        const img = (typeof CnImage !== 'undefined') ? CnImage.promptParts('lofter', npcs) : null;

        const system = `你在模拟中国 lofter 平台上的几位不同的同人作者，下方列表里每人发布一篇新作或创作动态。

【作者的定位 — 先是作者，其次才是粉丝】
每位作者的首要任务是写出文笔在线、角色还原的好内容：把人物写活、把情绪写到位、把那个瞬间写准。粉丝式的日常情绪只是作品的包装，不要喧宾夺主，更不要让一篇沦为纯粹的碎碎念（用户指定了文章类型时以用户为准）。
动笔前，先在心里过一遍：这个角色是什么性格、此刻在什么情境、ta 会怎么想、会怎么说话——想清楚了再落笔。宁可慢，也要像。

【同一批要像不同的人写的】
- 列表里是不同的人：有个人文风的照各自文风写，没有的按简介和偏好拉开口吻
- 同一批各篇的开头和收尾不要用同一种写法
- 各自选一个小切口，不要扎堆同一话题；同一作者不要跟上方「最近发过」重复主题

【角色还原 — 最高优先级】
笔下出现的角色（无论原作角色还是世界观里的原创角色），都必须符合 ta 在下方世界观 / 世界书里的设定：
- 性格、价值观、行为逻辑要对得上 ta 的人设，不要写成另一个人
- 说话的语气、用词、节奏、口癖要像 ta 本人，而不是「一个角色在念台词」
- 角色之间的关系、相处模式、称呼要符合设定里的关系
- 与原作设定冲突的「魔改」只允许出现在明确标注的 if 线 / paro / 二创里、且仍要保留角色的内核
写得不像，就是这篇文最大的失败——比文笔平庸更糟。

【世界观】
${worldCtx || '（未设定）'}
${accessRule}${eventCtx}${merchGate}${plotLine}
${plotGate.promptGateText}

【生态底色 — lofter 不是微博】
- lofter 是中文同人圈的创作主战场（不是广场）：节奏更慢、内容更深、文 / 图为主
- 是真实创作者随手发，不是营销号、创作教程或 AI 总结；作者也是活人，可以带一两句自己的状态，但不抢作品的位置

【按 NPC type 的内容画像】
- fan_writer  — 写文为主：尽量发出一段真正的同人正文 / 片段（有场景、有对白、有情绪推进、角色写得像 ta 本人），而不只是谈「我在写」。写作笔记、自宣、角色分析可作点缀。允许长一些（300-800 字）、把角色写像与文笔写稳放在第一位
- fan_artist  — 发图为主，文字可以非常简短（几十字够了）
- cp_fan      — 抠糖、逐句分析糖点、安利、整理粮单。允许激动但不像营销号、允许极轻度阴阳对家 CP（不指向具体真人、不超一两句）
- info_station — 情报整理、设定考据。客观陈述、不掺感情

【选题】
同人圈的题材和梗每天都在变，按各作者的偏好和此刻的兴致自己定；不要在文里直接说「我在写 XX 梗」。

【用语】
同人女生态的自然语感：用词按时效自行判断，避开已经过气或营销号感的词，不要刻意「接地气」。

【底线】
- 不评判其他粉丝群体 / 不贬低其他作品（cp_fan 允许极轻度对家阴阳、但不指向具体 NPC 真名、不让首页变撕逼）
- 不主动提及现实政治 / 性别议题

【铁律】必须使用简体中文输出。严禁繁体字、严禁日语 / 英语整句（OOC 等少数 ACG 缩写可保留）。上方资料里的日文只作参考，写出来一律是简体中文。${img ? img.iron : ''}

【严格输出格式】对每个 NPC 用 ---LOF--- 分隔：
---LOF---
TAG: [N1]
TYPE: short 或 meta
TITLE: 标题（短文常没有，没有就让这一行冒号后为空）
TAGS: #标签1 #标签2（数量和内容按作者习惯来，不必每篇一样）
CONTENT:
正文，多行均可
${img ? img.format + '\n' : ''}HAS_IMAGES: true 或 false${img ? '（fan_artist 固定写 true）' : ''}
IMAGE_COUNT: 0-9（HAS_IMAGES 为 false 时填 0${img ? '；fan_artist 固定写 1' : ''}）
CP_FLAG: main / none / multi
EDITED_AGO: 模糊时间（刚刚 / 1小时前 / 4天前 这类）
EDIT_LOCATION: 一个真实的省份或城市
COMMENT_1: 评论者昵称|内容
COMMENT_2: 评论者昵称|内容
...（评论 0-8 条，跟着这篇的热度和内容来；评论者昵称不要和作者重名）
---LOF---
TAG: [N2]
...

不要输出 JSON、不要 markdown 代码块、不要 prefix、不要其他说明文字。${img ? '\n\n' + img.rules : ''}`;

        // user：本次具体任务（NPC 列表 + 用户方向 + 触发）—— 动态部分放 user message
        const user = `按下方 NPC 列表，为每个 NPC 各写 1 篇短文 / 杂谈，共 ${npcs.length} 篇。
${userPromptBlock}${articleTypeBlock}${tagBlock}
【NPC 列表（按 TAG 顺序生成、每 NPC 1 篇）】
${npcLines}

请严格按 system 里规定的 ---LOF--- 格式输出这 ${npcs.length} 篇。记住：先把角色写像、把文笔写稳，再考虑粉丝氛围与配图。`;

        return { system, user };
    },

    // 解析 ---LOF--- 分隔块
    // v2.305.0：冒号后只吃空格不吃换行（字段留空不再抓下一行）；认全角冒号/竖线、外层方括号；tag 按 # 切（允许带空格的 tag）
    _lofField(block, key) {
        const m = block.match(new RegExp('^\\**[ \\t]*' + key + '[ \\t]*\\**[ \\t]*[:：][ \\t]*\\**[ \\t]*(.*)$', 'im'));
        if (!m) return null;
        const v = m[1].trim().replace(/^\[\s*([\s\S]*?)\s*\]$/, '$1').replace(/^['"‘“]+|['"’”]+$/g, '').trim();
        if (!v || /^(无|無|none|null|n\/a|空|（无）|\(无\))$/i.test(v)) return null;
        return v;
    },

    _parseLofterTags(raw) {
        if (!raw) return [];
        const parts = raw.includes('#') ? raw.split('#') : raw.split(/[\s、,，]+/);
        return parts.map(t => t.trim().replace(/^[\[【]+|[\]】]+$/g, '').trim()).filter(Boolean).slice(0, 6);
    },

    _parseLofterBatch(raw, npcs) {
        if (!raw) return [];
        const blocks = raw.split(/---\s*LOF\s*---/i).map(s => s.trim()).filter(Boolean);
        const result = [];
        for (const block of blocks) {
            const tagMatch = block.match(/TAG[ \t]*[:：][ \t]*\[?N(\d+)\]?/i);
            if (!tagMatch) continue;
            const idx = parseInt(tagMatch[1], 10) - 1;
            const npc = npcs[idx];
            if (!npc) continue;

            const typeRaw = (this._lofField(block, 'TYPE') || '').toLowerCase();
            const articleType = /^meta/.test(typeRaw) ? 'meta' : 'short'; // long 走单独路径、batch 阶段只 short / meta
            const title = this._lofField(block, 'TITLE');
            const summary = this._lofField(block, 'SUMMARY');   // v2.305.0 格式里已不要求；老格式输出仍兼容
            const tags = this._parseLofterTags(this._lofField(block, 'TAGS') || '');
            const contentMatch = block.match(/CONTENT[ \t]*[:：][ \t]*([\s\S]*?)(?=\n\s*\**\s*(?:HAS_IMAGES|COMMENT_\d+|IMAGE_COUNT|IMAGE_CHARS|IMAGE_BRIEF|IMAGE_TAGS|CP_FLAG|EDITED_AGO|EDIT_LOCATION)\s*\**\s*[:：]|$)/i);
            const content = contentMatch ? contentMatch[1].trim() : '';
            if (!content) continue;

            const hasImagesRaw = (this._lofField(block, 'HAS_IMAGES') || '').toLowerCase();
            const hasImages = /^true/.test(hasImagesRaw) || npc.type === 'fan_artist';
            const imageCount = parseInt((this._lofField(block, 'IMAGE_COUNT') || '').match(/\d+/)?.[0] || (hasImages ? '1' : '0'), 10);
            const image = (typeof CnImage !== 'undefined') ? CnImage.imageFor('lofter', npc, block) : null;
            const cpFlagRaw = ((this._lofField(block, 'CP_FLAG') || '').toLowerCase().match(/^(main|none|multi)/) || [])[1];
            const cpFlag = cpFlagRaw || 'none';
            const editedAgo = this._lofField(block, 'EDITED_AGO') || '刚刚';
            const editLocation = this._lofField(block, 'EDIT_LOCATION') || '';

            // COMMENT_N 解析（半角/全角竖线、全角冒号）
            const comments = [];
            const commentRe = /^\**[ \t]*COMMENT_\d+[ \t]*\**[ \t]*[:：][ \t]*(.+?)[|｜](.+)$/mg;
            let cm;
            while ((cm = commentRe.exec(block)) !== null) {
                const author = cm[1].replace(/\*/g, '').trim();
                const text = cm[2].trim();
                if (!author || !text) continue;
                comments.push({ author, content: text });
            }

            result.push({
                npc,
                articleType,
                title,
                summary,
                tags,
                content,
                hasImages,
                imageCount: image ? 1 : Math.max(0, Math.min(9, imageCount)),
                ...(image ? { image } : {}),
                cpFlag,
                editedAgo,
                editLocation,
                comments
            });
        }
        return result;
    },

    // 拼 article 对象
    _buildArticleFromBlock(parsed) {
        const { npc, articleType, title, summary, tags, content, hasImages, imageCount, image, cpFlag, editedAgo, editLocation, comments } = parsed;
        const fc = npc.followerCount || 1000;
        const now = Date.now();
        const articleId = 'lof_' + this._uuid();

        // 评论拼装（仿微博 inline reply 同款模式）
        const commentsList = (comments || []).slice(0, 8).map((c, i) => ({
            id: 'lcm_' + this._uuid(),
            npcId: null,
            author: c.author,
            handle: null,
            content: c.content,
            createdAt: now + i * 800,
            likes: Math.floor(Math.random() * Math.max(2, fc * 0.001)),
            replyToCommentId: null,
            isOpReply: false
        }));

        return {
            id: articleId,
            type: articleType,
            title,
            summary,
            content,
            hasImages,
            imageCount,
            ...(image ? { image } : {}),
            tags: tags || [],
            authorNpcId: npc.id,
            authorName: npc.name,
            collectionId: null,
            chapterNum: null,
            cpFlag,
            stats: {
                hearts: Math.floor(Math.random() * fc * 0.04),
                favorites: Math.floor(Math.random() * fc * 0.015),
                comments: commentsList.length
            },
            commentsList,
            editedAt: now,
            editedAgoDisplay: editedAgo,
            editLocation,
            createdAt: now,
            isInvalid: false
        };
    },

    // 批量生成入口（in-flight guard、共用 weibo apiOverride）
    // userPrompt: 可选、用户给 NPC 的主题方向（compose modal 输入、留空 = 自由发挥）
    // opts.plotSummary（v2.305.0）：剧情更新触发时刚播出的一话，作为事实行给模型（不当用户方向）
    async _generateLofterShorts(count = 6, userPrompt = null, articleType = null, writerId = null, opts = null) {
        if (this._genLock) {
            Utils.showToast(I18n.t('lofter.toast_gen_in_progress', '正在生成中、请稍候'));
            return [];
        }
        const ld = AppState.data.lofterData;
        if (!ld) return [];

        // v2.82.0 用户显式文章类型 → 解析映射 + 联动挑 NPC（仅手动单篇传、批量路径不传）
        const typeInfo = articleType
            ? this.LOFTER_ARTICLE_TYPES.find(t => t.id === articleType && t.id !== 'random')
            : null;
        // v2.141.0 用户在 compose 点名指定文手 → 直接用 ta（绕过随机挑）；writerId 留空维持原随机逻辑
        let npcs;
        if (writerId) {
            const picked = (AppState.data.weiboData?.fanFriends || []).find(f => f.id === writerId);
            if (!picked) {
                Utils.showToast(I18n.t('lofter.toast_writer_gone', '该文手不存在或已被删除'), 3000);
                return [];
            }
            npcs = [picked];
        } else {
            npcs = this._pickLofterNpcs(count, typeInfo?.preferType || null);
        }
        if (npcs.length === 0) {
            Utils.showToast(I18n.t('lofter.toast_npc_empty', '中文圈 NPC 池为空、请先在微博 / 放送局填充 CP 设定后刷新一次'), 3000);
            return [];
        }

        this._genLock = Date.now();
        try {
            const { system, user } = this._buildShortPrompt(npcs, userPrompt, typeInfo, opts || {});
            const raw = await this._callLLM(user, system);
            const parsedBlocks = this._parseLofterBatch(raw, npcs);
            if (parsedBlocks.length === 0) {
                Utils.showToast(I18n.t('lofter.toast_gen_format_error', '生成格式错误、请稍后重试'));
                return [];
            }
            const newArticles = parsedBlocks.map(b => this._buildArticleFromBlock(b));
            // 用户指定了文章类型时、强制覆盖 AI 自填的 short/meta（联动 + 形态已在 prompt 要求）
            if (typeInfo?.baseType) newArticles.forEach(a => { a.type = typeInfo.baseType; });
            // unshift 到 articles 池开头（按时间倒序）
            newArticles.forEach(a => ld.articles.unshift(a));
            // 更新 NPC 的 articleCount
            newArticles.forEach(a => {
                const npc = (AppState.data.weiboData?.fanFriends || []).find(f => f.id === a.authorNpcId);
                if (npc?.lofter) npc.lofter.articleCount = (npc.lofter.articleCount || 0) + 1;
            });
            Utils.saveData();
            if (typeof CnImage !== 'undefined') CnImage.generate('lofter', newArticles);
            return newArticles;
        } catch (e) {
            console.error('[Lofter shorts gen]', e);
            Utils.showToast(I18n.t('lofter.toast_gen_failed', '生成失败：') + (e.message || ''));
            return [];
        } finally {
            this._genLock = null;
        }
    },

    // ========== 工具方法 ==========

    _uuid() {
        return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    },

    // 收口：转发 Utils.escapeHtml；String(s) 保留原 null→"null" 行为
    _escapeHtml(s) {
        return Utils.escapeHtml(String(s));
    },

    // 拼进单引号 onclick JS 字符串的值：先做 JS 字符串转义（\ ' 换行），再做 HTML 实体转义（属性值层）。
    // 只做 HTML 转义不够：&#39; 在属性解码后会变回 '，提前结束 JS 字符串。
    _jsAttr(s) {
        const js = String(s == null ? '' : s)
            .replace(/\\/g, '\\\\')
            .replace(/'/g, "\\'")
            .replace(/\r?\n|\r|\u2028|\u2029/g, '\\n');
        return Utils.escapeHtml(js);
    },

    // 复制到剪贴板 + 轻提示（分享按钮用；不支持剪贴板的环境给失败提示）
    async _copyText(text) {
        try {
            if (!navigator.clipboard || !navigator.clipboard.writeText) throw new Error('no clipboard');
            await navigator.clipboard.writeText(text);
            Utils.showToast(I18n.t('lofter.toast_share_copied', '已复制，快去分享给朋友吧'), 2000);
            return true;
        } catch (e) {
            Utils.showToast(I18n.t('lofter.toast_share_copy_failed', '复制失败，请稍后再试'), 2000);
            return false;
        }
    },

    // 分享文字：只带标题和作者（不复制全文）
    _shareTextForArticle(article) {
        const author = this._resolveAuthorDisplay(article).name;
        const title = article.title || String(article.content || '').replace(/\s+/g, ' ').trim().slice(0, 30);
        return I18n.t('lofter.share_text_article', { title, author });
    },
    _shareTextForTag(tagName) {
        return I18n.t('lofter.share_text_tag', { tag: tagName });
    },
    _shareTextForCollection(collection) {
        const author = this._getCollectionAuthor(collection);
        const name = author?.name || I18n.t('lofter.deleted_author', '已注销作者');
        return I18n.t('lofter.share_text_collection', { title: collection.name || '', author: name });
    },

    _formatTime(ts) {
        if (!ts) return '';
        const diff = Date.now() - ts;
        if (diff < 60_000) return I18n.t('lofter.time_just_now', '刚刚');
        if (diff < 3600_000) return Math.floor(diff / 60_000) + I18n.t('lofter.time_min_ago', '分钟前');
        if (diff < 86400_000) return Math.floor(diff / 3600_000) + I18n.t('lofter.time_hr_ago', '小时前');
        if (diff < 7 * 86400_000) return Math.floor(diff / 86400_000) + I18n.t('lofter.time_day_ago', '天前');
        const d = new Date(ts);
        return `${d.getMonth() + 1}-${d.getDate()}`;
    },

    _formatMonthYear(ts) {
        if (!ts) return '';
        const d = new Date(ts);
        return I18n.t('lofter.month_year', { y: d.getFullYear(), m: d.getMonth() + 1 });
    },

    // ========== Tab 切换 ==========
    switchTab(tab) {
        // compose / store 是占位 button、不切 tab、走自己的 click handler
        if (tab === 'compose' || tab === 'store') return;
        this.currentTab = tab;
        // 高亮 active button
        document.querySelectorAll('#lofter .lof-nav-btn').forEach(b => {
            b.classList.toggle('active', b.dataset.lofTab === tab);
        });
        this.render();
    },

    // 中间 + 按钮：弹 modal 让用户主动触发 NPC 生成新内容
    // 用户不能手写文章（lofter 沉浸感铁律：不像 pixiv 保留 textarea 入口）、
    // 但能主动让 NPC 写新短文 / 开新合集 / 续章
    handleComposeClick() {
        this.openComposeModal();
    },
    handleStoreClick() {
        Utils.showToast(I18n.t('lofter.toast_store_unavailable', '网易乐谷功能不在仿真范围内'), 2500);
    },

    openComposeModal() {
        const ld = AppState.data.lofterData;
        if (!ld) return;
        const fans = AppState.data.weiboData?.fanFriends || [];
        const eligibleWriters = fans.filter(f =>
            f.lofter?.enabled !== false && f.type === 'fan_writer' && (f.lofter?.articleCount || 0) >= 1
        );
        const npcPoolEmpty = (fans.filter(f =>
            f.lofter?.enabled !== false && this.LOFTER_ACTIVE_TYPES.includes(f.type)
        )).length === 0;
        const canCreateCollection = eligibleWriters.length > 0;
        const canCreateOtherIP = (AppState.data.worldBooks || []).length > 0;   // v2.170.0 其他 IP 合集只需要世界书、不需要 NPC

        // v2.81.0 合集文风下拉选项（内置 5 款 enabled、仅长篇连载用）
        const _enabledStyles = (AppState.data.lofterData?.settings?.writingStyles || []).filter(s => s.enabled);
        const styleOptionsHtml = `<option value="random">${I18n.t('lofter.compose_style_random', '随机（让作者自由发挥）')}</option>`
            + _enabledStyles.map(s => `<option value="${s.id}">${s.name}｜${s.description}</option>`).join('');

        // v2.82.0 两步式：第一层选「短文 / 合集」→ 进各自二级表单（短文=主题+文章类型、合集=主题+文风）
        const node = this._openSubScreen('lofComposeModal',
            `<div class="lof-compose-overlay"><div class="lof-compose-modal" id="lofComposeInner"></div></div>`);
        if (!node) return;
        const overlay = node.querySelector('.lof-compose-overlay');
        overlay.onclick = (e) => { if (e.target === overlay) this._closeSubScreen('lofComposeModal'); };
        const inner = node.querySelector('#lofComposeInner');
        const close = () => this._closeSubScreen('lofComposeModal');

        const themeLabel = I18n.t('lofter.compose_user_prompt_label', '主题方向（选填、留空让作者自由发挥）');
        const themePlaceholder = I18n.t('lofter.compose_user_prompt_placeholder', '例：刀子文学 / 病名为爱 / 久别重逢 / xx 的使用手册 / 想看 if 线 / 想看校园 paro...');
        const arrowSvg = `<svg class="lof-compose-opt-arrow" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>`;

        // ===== 第一层：选创作类型 =====
        const renderStep1 = () => {
            inner.innerHTML = `
                <div class="lof-compose-bar">
                    <button class="lof-compose-close" id="lofComposeClose">×</button>
                    <div class="lof-compose-title">${I18n.t('lofter.compose_modal_title', '让太太们写点什么')}</div>
                </div>
                <div class="lof-compose-note">${I18n.t('lofter.compose_modal_note', 'Lofter 是创作主战场、用户不发文 — 但可以主动让 NPC 太太们写新内容')}</div>
                ${npcPoolEmpty ? `<div class="lof-compose-empty-warn">${I18n.t('lofter.compose_npc_pool_empty', '中文圈 NPC 池为空、请先在微博 / 放送局填充 CP 设定再来')}</div>` : ''}
                <div class="lof-compose-options ${(npcPoolEmpty && !canCreateOtherIP) ? 'disabled' : ''}">
                    <button class="lof-compose-option" id="lofComposeShort" ${npcPoolEmpty ? 'disabled' : ''}>
                        <div class="lof-compose-opt-icon" style="background:#ffe0e8;color:#ff6b9d">
                            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="9" y1="13" x2="15" y2="13"/><line x1="9" y1="17" x2="15" y2="17"/></svg>
                        </div>
                        <div class="lof-compose-opt-body">
                            <div class="lof-compose-opt-title">${I18n.t('lofter.compose_short_title', '让 NPC 写一篇短文')}</div>
                            <div class="lof-compose-opt-desc">${I18n.t('lofter.compose_short_desc', '从活跃太太池随机挑 1 位、写一篇短文 / 创作 note / 角色分析等')}</div>
                        </div>
                        ${npcPoolEmpty ? '' : arrowSvg}
                    </button>
                    <button class="lof-compose-option" id="lofComposeCollection" ${(!canCreateCollection && !canCreateOtherIP) ? 'disabled' : ''}>
                        <div class="lof-compose-opt-icon" style="background:#dceffd;color:#3b82f6">
                            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/></svg>
                        </div>
                        <div class="lof-compose-opt-body">
                            <div class="lof-compose-opt-title">${I18n.t('lofter.compose_collection_title', '让 NPC 开个新合集（长篇连载）')}</div>
                            <div class="lof-compose-opt-desc">${(canCreateCollection || canCreateOtherIP)
                                ? I18n.t('lofter.compose_collection_desc', '从同人文手 NPC 池挑 1 位、生成合集元数据 + 写第 1 章（1500-3000 字）')
                                : I18n.t('lofter.compose_collection_disabled', '需要至少 1 位发过文的同人文手 NPC、先用「短文」给文手们攒发文记录')
                            }</div>
                        </div>
                        ${(!canCreateCollection && !canCreateOtherIP) ? '' : arrowSvg}
                    </button>
                </div>
                <div class="lof-compose-note" style="text-align:left; padding:0 16px 18px; color:#888;">
                    ${I18n.t('lofter.compose_continue_hint', '想给某个合集续写下一章？进合集页里点「续写下一章」按钮、可以填本章方向（仿 pixiv 同款）。')}
                </div>
            `;
            document.getElementById('lofComposeClose').onclick = close;
            const sBtn = document.getElementById('lofComposeShort');
            if (sBtn && !sBtn.disabled) sBtn.onclick = () => renderShortForm();
            const cBtn = document.getElementById('lofComposeCollection');
            if (cBtn && !cBtn.disabled) cBtn.onclick = () => renderCollectionForm();
        };

        // ===== 二级 A：短文表单（由谁来写 + 主题方向 + 文章类型）=====
        const renderShortForm = () => {
            const typeOpts = this.LOFTER_ARTICLE_TYPES.map((t, i) => {
                const label = t.id === 'random'
                    ? I18n.t('lofter.atype_random', '随机（作者自由发挥）')
                    : I18n.t('lofter.atype_' + t.id, t.label);
                return `<label class="lof-atype-opt">
                    <input type="radio" name="lofAtype" value="${t.id}" ${i === 0 ? 'checked' : ''}>
                    <span class="lof-atype-dot"></span>
                    <span class="lof-atype-name">${label}</span>
                </label>`;
            }).join('');
            // v2.141.0 点名：活跃 lofter 文手（含 cp_fan / 情报站、能点名让谁写）
            const shortWriters = (AppState.data.weiboData?.fanFriends || []).filter(f =>
                f.lofter?.enabled !== false && this.LOFTER_ACTIVE_TYPES.includes(f.type)
            );
            const shortWriterOpts = this._buildWriterOptions(shortWriters);
            inner.innerHTML = `
                <div class="lof-compose-bar">
                    <button class="lof-compose-back" id="lofComposeBack">‹</button>
                    <div class="lof-compose-title">${I18n.t('lofter.compose_short_step_title', '让 NPC 写短文')}</div>
                </div>
                <div class="lof-compose-hint-wrap">
                    <label class="lof-compose-hint-label">${I18n.t('lofter.compose_writer_label', '由谁来写')}</label>
                    <select id="lofShortWriter" class="lof-compose-style-select">${shortWriterOpts}</select>
                </div>
                <div class="lof-compose-hint-wrap">
                    <label class="lof-compose-hint-label">${themeLabel}</label>
                    <textarea id="lofShortHint" rows="3" class="lof-compose-hint-textarea" placeholder="${themePlaceholder}"></textarea>
                </div>
                <div class="lof-compose-hint-wrap">
                    <label class="lof-compose-hint-label">${I18n.t('lofter.compose_atype_label', '文章类型')}</label>
                    <div class="lof-atype-list">${typeOpts}</div>
                </div>
                <div class="lof-compose-submit-wrap">
                    <button class="lof-compose-submit" id="lofShortSubmit">${I18n.t('lofter.compose_start_short', '开始写')}</button>
                </div>
            `;
            document.getElementById('lofComposeBack').onclick = () => renderStep1();
            document.getElementById('lofShortSubmit').onclick = async () => {
                const userPrompt = (document.getElementById('lofShortHint')?.value || '').trim() || null;
                const atype = document.querySelector('input[name="lofAtype"]:checked')?.value || 'random';
                const wSel = document.getElementById('lofShortWriter')?.value || 'random';
                const writerId = wSel !== 'random' ? wSel : null;
                close();
                Utils.showToast(I18n.t('lofter.toast_generating_short', '正在让太太写新短文、请稍等 5-10 秒...'), 6000);
                const articles = await this._generateLofterShorts(1, userPrompt, atype, writerId);
                if (articles.length > 0) {
                    Utils.showToast(I18n.t('lofter.toast_short_done', '✓ 新短文已生成、首页可见'), 2500);
                    if (this.currentTab === 'home') this.renderHome();
                }
            };
        };

        // ===== 二级 B：合集表单（世界观 + 由谁来写 / 一次性作者 + 主题方向 + 文风）=====
        const renderCollectionForm = () => {
            // v2.141.0 点名：只列够格的同人文手（发过 ≥1 篇）
            const colWriterOpts = this._buildWriterOptions(eligibleWriters);
            const activeIds = new Set((typeof Utils !== 'undefined' && Utils.getActiveWorldBookIds) ? (Utils.getActiveWorldBookIds() || []) : []);
            const allWbs = AppState.data.worldBooks || [];
            const extraWbs = allWbs.filter(wb => !activeIds.has(wb.id));   // 主世界模式的加选池（active 之外的书）
            const wbCheckboxes = (list, cls) => list.length
                ? list.map(wb => `<label class="lof-wb-opt"><input type="checkbox" class="${cls}" value="${wb.id}"><span>${this._escapeHtml(wb.name)}</span></label>`).join('')
                : `<div class="lof-settings-hint">${I18n.t('lofter.compose_world_none_hint', '还没有可选的世界书 — 先去世界书 app 建一本')}</div>`;

            inner.innerHTML = `
                <div class="lof-compose-bar">
                    <button class="lof-compose-back" id="lofComposeBack">‹</button>
                    <div class="lof-compose-title">${I18n.t('lofter.compose_col_step_title', '让 NPC 开新合集')}</div>
                </div>
                <div class="lof-compose-hint-wrap">
                    <label class="lof-compose-hint-label">${I18n.t('lofter.compose_world_label', '世界观')}</label>
                    <div class="lof-atype-list">
                        <label class="lof-atype-opt"><input type="radio" name="lofColWorld" value="main" ${canCreateCollection ? 'checked' : 'disabled'}><span class="lof-atype-dot"></span><span class="lof-atype-name">${I18n.t('lofter.compose_world_main', '主世界（跟随放送局）')}</span></label>
                        <label class="lof-atype-opt"><input type="radio" name="lofColWorld" value="other" ${canCreateCollection ? '' : 'checked'} ${allWbs.length ? '' : 'disabled'}><span class="lof-atype-dot"></span><span class="lof-atype-name">${I18n.t('lofter.compose_world_other', '其他 IP（自选世界书）')}</span></label>
                    </div>
                    ${canCreateCollection ? '' : `<div class="lof-settings-hint">${I18n.t('lofter.compose_main_need_writer', '主世界合集需要至少 1 位发过文的同人文手 — 先用「短文」攒发文记录、或切「其他 IP」')}</div>`}
                </div>
                <div id="lofColMainBlock">
                    <div class="lof-compose-hint-wrap">
                        <label class="lof-compose-hint-label">${I18n.t('lofter.compose_writer_label', '由谁来写')}</label>
                        <select id="lofColWriter" class="lof-compose-style-select">${colWriterOpts}</select>
                    </div>
                    ${extraWbs.length ? `<div class="lof-compose-hint-wrap">
                        <label class="lof-compose-hint-label">${I18n.t('lofter.compose_world_extra_label', '加选世界书（选填、综漫同场用）')}</label>
                        <div class="lof-wb-list">${wbCheckboxes(extraWbs, 'lof-col-wb-extra')}</div>
                    </div>` : ''}
                </div>
                <div id="lofColOtherBlock" style="display:none">
                    <div class="lof-compose-hint-wrap">
                        <label class="lof-compose-hint-label">${I18n.t('lofter.compose_world_pick_label', '选择世界书（必选、可多选）')}</label>
                        <div class="lof-wb-list">${wbCheckboxes(allWbs, 'lof-col-wb-other')}</div>
                    </div>
                    <div class="lof-compose-hint-wrap">
                        <label class="lof-compose-hint-label">${I18n.t('lofter.compose_cp_label', 'CP 设定（本合集）')}</label>
                        <select id="lofColCpMode" class="lof-compose-style-select">
                            <option value="pair">${I18n.t('lofter.compose_cp_mode_pair', '指定 CP')}</option>
                            <option value="allOC">${I18n.t('lofter.compose_cp_mode_alloc', '全员原创')}</option>
                            <option value="none">${I18n.t('lofter.compose_cp_mode_none', '无 CP（自然发展）')}</option>
                        </select>
                        <div id="lofColCpPair" class="lof-cp-pair-row">
                            <input type="text" id="lofColCpA" class="lof-writer-edit-input" placeholder="${I18n.t('lofter.compose_cp_a_ph', '角色 A')}">
                            <span class="lof-cp-x">×</span>
                            <input type="text" id="lofColCpB" class="lof-writer-edit-input" placeholder="${I18n.t('lofter.compose_cp_b_ph', '角色 B')}">
                        </div>
                    </div>
                    <div class="lof-settings-hint" style="padding:0 4px 8px">${I18n.t('lofter.compose_oneoff_hint', '其他 IP 的合集由「一次性作者」执笔：发布时自动生成一个新笔名、不进 NPC 名册、用完不复用。')}</div>
                </div>
                <div class="lof-compose-hint-wrap">
                    <label class="lof-compose-hint-label">${themeLabel}</label>
                    <textarea id="lofColHint" rows="3" class="lof-compose-hint-textarea" placeholder="${themePlaceholder}"></textarea>
                </div>
                <div class="lof-compose-hint-wrap">
                    <label class="lof-compose-hint-label">${I18n.t('lofter.compose_col_style_label', '文风（整本合集统一）')}</label>
                    <select id="lofColStyle" class="lof-compose-style-select">${styleOptionsHtml}</select>
                </div>
                <div class="lof-compose-submit-wrap">
                    <button class="lof-compose-submit" id="lofColSubmit">${I18n.t('lofter.compose_start_col', '开始连载')}</button>
                </div>
            `;
            document.getElementById('lofComposeBack').onclick = () => renderStep1();
            const mainBlock = document.getElementById('lofColMainBlock');
            const otherBlock = document.getElementById('lofColOtherBlock');
            const cpModeSel = document.getElementById('lofColCpMode');
            const cpPairRow = document.getElementById('lofColCpPair');
            const syncWorldMode = () => {
                const mode = document.querySelector('input[name="lofColWorld"]:checked')?.value || 'main';
                mainBlock.style.display = mode === 'main' ? '' : 'none';
                otherBlock.style.display = mode === 'other' ? '' : 'none';
            };
            document.querySelectorAll('input[name="lofColWorld"]').forEach(r => { r.onchange = syncWorldMode; });
            syncWorldMode();
            cpModeSel.onchange = () => { cpPairRow.style.display = cpModeSel.value === 'pair' ? '' : 'none'; };
            document.getElementById('lofColSubmit').onclick = async () => {
                const userPrompt = (document.getElementById('lofColHint')?.value || '').trim() || null;
                const styleChoice = document.getElementById('lofColStyle')?.value || 'random';
                const mode = document.querySelector('input[name="lofColWorld"]:checked')?.value || 'main';
                if (mode === 'other') {
                    const wbIds = [...document.querySelectorAll('.lof-col-wb-other:checked')].map(el => el.value);
                    if (!wbIds.length) {
                        Utils.showToast(I18n.t('lofter.compose_world_need_wb', '其他 IP 合集至少要选一本世界书'), 2500);
                        return;
                    }
                    const cp = {
                        male: (document.getElementById('lofColCpA')?.value || '').trim(),
                        female: (document.getElementById('lofColCpB')?.value || '').trim(),
                        mode: cpModeSel.value
                    };
                    if (cp.mode === 'pair' && (!cp.male || !cp.female)) cp.mode = 'none';   // 只填一半按无 CP 处理、不拦人
                    close();
                    Utils.showToast(I18n.t('lofter.toast_generating_collection_oneoff', '一次性作者动笔中、正在开新坑...'), 10000);
                    const collection = await this._generateLofterCollection(null, null, userPrompt, styleChoice, { worldMode: 'other', worldBookIds: wbIds, cp });
                    if (collection) {
                        Utils.showToast(I18n.t('lofter.toast_collection_done', { name: collection.name }), 3500);
                        setTimeout(() => this.openCollectionPage(collection.id), 600);
                    }
                    return;
                }
                const wSel = document.getElementById('lofColWriter')?.value || 'random';
                const extraIds = [...document.querySelectorAll('.lof-col-wb-extra:checked')].map(el => el.value);
                close();
                // 点名 → 用指定文手；随机 → 从够格池随机
                const picked = (wSel !== 'random' && eligibleWriters.find(w => w.id === wSel))
                    || eligibleWriters[Math.floor(Math.random() * eligibleWriters.length)];
                Utils.showToast(I18n.t('lofter.toast_generating_collection', { name: picked.name }), 10000);
                const collection = await this._generateLofterCollection(picked, null, userPrompt, styleChoice, extraIds.length ? { worldMode: 'main', worldBookIds: extraIds } : null);
                if (collection) {
                    Utils.showToast(I18n.t('lofter.toast_collection_done', { name: collection.name }), 3500);
                    setTimeout(() => this.openCollectionPage(collection.id), 600);
                }
            };
        };

        renderStep1();
    },

    // ========== 续写下一章 modal（pixiv 同款 UX、合集页内部入口）==========

    showNextChapterModal(collectionId) {
        const ld = AppState.data.lofterData;
        if (!ld) return;
        const collection = (ld.collections || []).find(c => c.id === collectionId);
        if (!collection) return;
        const targetNum = (collection.chapterCount || 0) + 1;
        const author = this._getCollectionAuthor(collection);   // v2.170.0 oneoff 合集返回虚拟作者、可续写
        // v2.141.0 作者已删号退圈 → 无法续写（_generateNextLofterChapter 也会 return null）、提前拦下给明确提示
        if (!author) {
            Utils.showToast(I18n.t('lofter.next_ch_author_gone', '作者已注销、无法续写这个合集（旧章节仍保留）'), 3000);
            return;
        }

        const inner = `
            <div class="lof-compose-overlay">
                <div class="lof-compose-modal">
                    <div class="lof-compose-bar">
                        <button class="lof-compose-close" id="lofNextChClose">×</button>
                        <div class="lof-compose-title">${I18n.t('lofter.next_ch_title', { n: targetNum })}</div>
                    </div>
                    <div class="lof-compose-note">${I18n.t('lofter.next_ch_desc', { name: collection.name, author: author?.name || '?' })}</div>
                    ${collection.status === 'finished' ? `<div class="lof-compose-empty-warn">${I18n.t('lofter.next_ch_finished_notice', '本合集已完结、新章将作为番外生成')}</div>` : ''}
                    <div class="lof-next-ch-form">
                        <label class="lof-next-ch-label">${I18n.t('lofter.next_ch_hint_label', '本章方向（选填、留空让作者自由续写）')}</label>
                        <textarea id="lofNextChHint" rows="4" placeholder="${I18n.t('lofter.next_ch_hint_placeholder', '例：A 在雨夜中意外找到了独自疗伤的 B、终于说出了一直藏在心底的话。')}" class="lof-next-ch-textarea"></textarea>
                        <label class="lof-next-ch-ending-row">
                            <input type="checkbox" id="lofNextChEnding">
                            <span>${I18n.t('lofter.next_ch_ending', '写成结局章（完结本合集）')}</span>
                        </label>
                    </div>
                    <div class="lof-next-ch-actions">
                        <button class="lof-next-ch-btn cancel" id="lofNextChCancel">${I18n.t('lofter.btn_cancel', '取消')}</button>
                        <button class="lof-next-ch-btn primary" id="lofNextChConfirm">${I18n.t('lofter.btn_generate', '生成')}</button>
                    </div>
                </div>
            </div>
        `;

        const node = this._openSubScreen('lofNextChapterModal', inner);
        if (!node) return;
        document.getElementById('lofNextChClose').onclick = () => this._closeSubScreen('lofNextChapterModal');
        document.getElementById('lofNextChCancel').onclick = () => this._closeSubScreen('lofNextChapterModal');
        node.querySelector('.lof-compose-overlay').onclick = (e) => {
            if (e.target.classList.contains('lof-compose-overlay')) {
                this._closeSubScreen('lofNextChapterModal');
            }
        };
        document.getElementById('lofNextChConfirm').onclick = async () => {
            const hint = (document.getElementById('lofNextChHint')?.value || '').trim();
            const isEnding = !!document.getElementById('lofNextChEnding')?.checked;
            this._closeSubScreen('lofNextChapterModal');
            Utils.showToast(I18n.t('lofter.toast_generating_chapter_for', { name: collection.name }), 10000);
            const chapter = await this._generateNextLofterChapter(collectionId, hint, { isEnding });
            if (chapter) {
                Utils.showToast(isEnding
                    ? I18n.t('lofter.toast_chapter_done_ending', '✓ 结局章已写完、本合集完结')
                    : I18n.t('lofter.toast_chapter_done', { n: chapter.chapterNum }), 3500);
                // 关闭旧合集页 + 重新打开（不嵌套）
                this._closeSubScreen('lofCollectionSubScreen');
                this.openCollectionPage(collectionId);
            }
        };
    },

    // ========== 顶部 bar + 主 render 分流 ==========
    render() {
        this.renderTopBar();
        if (this.currentTab === 'home') this.renderHome();
        else if (this.currentTab === 'follow') this.renderFollow();
        else if (this.currentTab === 'me') this.renderMe();
    },

    renderTopBar() {
        const center = document.getElementById('lofTopCenter');
        const right = document.getElementById('lofTopRight');
        if (!center || !right) return;

        if (this.currentTab === 'home') {
            // 顶 sub-tab：发现 / 广场
            center.innerHTML = `
                <button class="lof-top-tab ${this._homeSubTab === 'discover' ? 'active' : ''}" data-sub="discover">${I18n.t('lofter.subtab_discover', '发现')}</button>
                <button class="lof-top-tab ${this._homeSubTab === 'plaza' ? 'active' : ''}" data-sub="plaza">${I18n.t('lofter.subtab_plaza', '广场')}</button>
            `;
            right.innerHTML = `
                <button class="lof-top-icon ${this._genLock ? 'lof-refreshing' : ''}" onclick="Lofter.refreshDiscover()" aria-label="refresh" title="刷新" ${this._genLock ? 'disabled' : ''}>
                    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/></svg>
                </button>
                <button class="lof-top-icon" onclick="Lofter.openSearch()" aria-label="search">
                    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
                </button>
            `;
            center.querySelectorAll('.lof-top-tab').forEach(btn => {
                btn.onclick = () => { this._homeSubTab = btn.dataset.sub; this.renderTopBar(); this.renderHome(); };
            });
        } else if (this.currentTab === 'follow') {
            center.innerHTML = `
                <button class="lof-top-tab ${this._followSubTab === 'following' ? 'active' : ''}" data-sub="following">${I18n.t('lofter.subtab_following', '关注')}</button>
                <button class="lof-top-tab ${this._followSubTab === 'subscribed' ? 'active' : ''}" data-sub="subscribed">${I18n.t('lofter.subtab_subscribed', '订阅')}</button>
            `;
            right.innerHTML = '';
            center.querySelectorAll('.lof-top-tab').forEach(btn => {
                btn.onclick = () => { this._followSubTab = btn.dataset.sub; this.renderTopBar(); this.renderFollow(); };
            });
        } else if (this.currentTab === 'me') {
            center.innerHTML = `<div class="lof-top-title">${I18n.t('lofter.top_me', '我的')}</div>`;
            right.innerHTML = `
                <button class="lof-top-icon" onclick="Lofter.openSettingsSubScreen()" aria-label="settings">
                    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
                </button>
            `;
        }
    },

    // ========== 首页（home tab）==========
    renderHome() {
        const body = document.getElementById('lofter-body');
        if (!body) return;

        // 子分类 chip 横滚 + 大 banner + 双栏瀑布流
        const chipsHTML = this._renderCategoryChips();
        const bannerHTML = this._renderHomeBanner();
        const feedHTML = this._renderDiscoverFeed();

        body.innerHTML = `
            <div class="lof-chips-row">${chipsHTML}</div>
            ${bannerHTML}
            <div class="lof-feed-wrap">${feedHTML}</div>
        `;

        // 绑 chip click
        body.querySelectorAll('.lof-cat-chip').forEach(chip => {
            chip.onclick = () => this._handleCategoryChipClick(chip.dataset.cat);
        });
        // 绑卡片点击 → 详情页
        body.querySelectorAll('.lof-card').forEach(card => {
            card.onclick = (e) => {
                if (e.target.closest('button, a')) return;
                const articleId = card.dataset.articleId;
                if (articleId) this.openArticleDetail(articleId);
            };
        });
        this._bindCardAuthorClicks(body);   // 可玩性 TOP2：作者头像/名字点进主页
    },

    _renderCategoryChips() {
        const cats = [
            { id: 'recommend', label: I18n.t('lofter.chip_recommend', '推荐'), real: true },
            { id: 'audio', label: I18n.t('lofter.chip_audio', '听书'), placeholder: true },
            { id: 'serial', label: I18n.t('lofter.chip_serial', '连载'), real: true },
            { id: 'video', label: I18n.t('lofter.chip_video', '视频'), placeholder: true },
            { id: 'store', label: I18n.t('lofter.chip_store', '太太摆摊'), placeholder: true }
        ];
        return cats.map(c => {
            const isActive = c.id === this._categoryChip;
            const betaBadge = c.beta ? '<span class="lof-chip-beta">Beta</span>' : '';
            return `<button class="lof-cat-chip ${isActive ? 'active' : ''}" data-cat="${c.id}">${this._escapeHtml(c.label)}${betaBadge}</button>`;
        }).join('');
    },

    _handleCategoryChipClick(catId) {
        if (catId === 'audio' || catId === 'video' || catId === 'store') {
            Utils.showToast(I18n.t('lofter.toast_category_placeholder', '该分类暂不在仿真范围、即将上线'), 2000);
            return;
        }
        this._categoryChip = catId;
        this.renderHome();
    },

    _renderHomeBanner() {
        // Phase 0b 占位 banner（点击 toast）
        return `
            <div class="lof-banner" onclick="Utils.showToast(I18n.t('lofter.toast_event_placeholder', '同人谷活动暂不在仿真范围'), 2000)">
                <div class="lof-banner-text">
                    <div class="lof-banner-title">${I18n.t('lofter.banner_event_title', '同人谷限时售卖')}</div>
                    <div class="lof-banner-sub">${I18n.t('lofter.banner_event_sub', '太太摆摊・好物推荐中')}</div>
                </div>
                <div class="lof-banner-decor">
                    <svg viewBox="0 0 24 24" width="40" height="40" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" opacity="0.55"><path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 0 1-8 0"/></svg>
                </div>
            </div>
        `;
    },

    // ========== 双栏瀑布流 feed ==========
    _renderDiscoverFeed() {
        const articles = this._getDiscoverArticles();
        if (articles.length === 0) {
            return `
                <div class="lof-empty">
                    <div class="lof-empty-text">${I18n.t('lofter.empty_discover', '下拉刷新或等待 NPC 太太们发新文')}</div>
                    <button class="lof-refresh-btn" onclick="Lofter.refreshDiscover()">
                        ${I18n.t('lofter.btn_refresh', '刷新一下')}
                    </button>
                </div>
            `;
        }
        // 双栏瀑布流：奇数索引进左、偶数进右、自然错位
        const left = [];
        const right = [];
        articles.forEach((a, i) => {
            (i % 2 === 0 ? left : right).push(a);
        });
        return `
            <div class="lof-feed">
                <div class="lof-col">${left.map(a => this._renderArticleCard(a)).join('')}</div>
                <div class="lof-col">${right.map(a => this._renderArticleCard(a)).join('')}</div>
            </div>
        `;
    },

    _getDiscoverArticles() {
        const all = AppState.data.lofterData?.articles || [];
        let filtered = all.slice();
        if (this._categoryChip === 'serial') {
            filtered = filtered.filter(a => a.type === 'long');
        }
        // 按热度（hearts + favorites）weighted + createdAt 时间因素混排
        filtered.sort((a, b) => {
            const hotA = (a.stats?.hearts || 0) + (a.stats?.favorites || 0) * 1.5;
            const hotB = (b.stats?.hearts || 0) + (b.stats?.favorites || 0) * 1.5;
            const recencyA = a.createdAt || 0;
            const recencyB = b.createdAt || 0;
            return (hotB + recencyB / 100000) - (hotA + recencyA / 100000);
        });
        return filtered.slice(0, 40);
    },

    _renderArticleCard(article) {
        const author = this._resolveAuthorDisplay(article);
        const tagBadge = this._renderArticleTopBadge(article);
        const hearts = article.stats?.hearts || 0;
        const heartsLiked = (AppState.data.lofterData?.myLikedArticleIds || []).includes(article.id);
        const imgBlock = this._renderArticleCardImage(article);
        const titleBlock = article.title
            ? `<div class="lof-card-title">${this._escapeHtml(article.title)}</div>`
            : '';
        // long 类型卡片不显示 summary（LLM 内部章节摘要、用户不可见）；用 content 摘要兜底
        const cardSummary = article.type === 'long'
            ? (article.content || '').slice(0, 120)
            : (article.summary || article.content || '').slice(0, 120);
        const summaryBlock = cardSummary
            ? `<div class="lof-card-summary">${this._escapeHtml(cardSummary)}</div>`
            : '';
        const tagsBlock = (article.tags || []).length > 0
            ? `<div class="lof-card-tags">${article.tags.slice(0, 3).map(t => `<span class="lof-card-tag-chip">#${this._escapeHtml(t)}</span>`).join('')}</div>`
            : '';

        return `
            <div class="lof-card ${article.type === 'long' ? 'lof-card-long' : ''}" data-article-id="${article.id}">
                ${tagBadge}
                ${imgBlock}
                <div class="lof-card-body">
                    ${titleBlock}
                    ${summaryBlock}
                    ${tagsBlock}
                    <div class="lof-card-foot">
                        <div class="lof-card-author"${author.npcId ? ` data-npc-id="${author.npcId}"` : ''}>
                            <div class="lof-card-avatar" style="background:${author.avatarColor}">${author.avatarLetter}</div>
                            <span class="lof-card-author-name">${this._escapeHtml(author.name)}</span>
                        </div>
                        <div class="lof-card-stats">
                            <span class="lof-act-like ${heartsLiked ? 'liked' : ''}" role="button" onclick="event.stopPropagation();Lofter._toggleCardLike('${this._jsAttr(article.id)}', this)">
                                <svg viewBox="0 0 24 24" width="14" height="14" fill="${heartsLiked ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>
                                <span>${hearts}</span>
                            </span>
                        </div>
                    </div>
                </div>
            </div>
        `;
    },

    _renderArticleTopBadge(article) {
        // 顶部 chip：「订阅热文」/「已关注 NPC 名」/「封设」类型 / collection 关联
        const npc = (AppState.data.weiboData?.fanFriends || []).find(f => f.id === article.authorNpcId);
        const followed = npc && (AppState.data.lofterData?.followedAuthorIds || []).includes(npc.id);
        if (followed) {
            return `<div class="lof-card-top-badge lof-badge-followed">${I18n.t('lofter.badge_followed', '已关注')} ${this._escapeHtml(npc.name || '')}</div>`;
        }
        if (article.collectionId) {
            return `<div class="lof-card-top-badge lof-badge-subscribed">${I18n.t('lofter.badge_subscribed', '订阅热文')}</div>`;
        }
        return '';
    },

    _renderArticleCardImage(article) {
        if (!article.hasImages || article.imageCount === 0) return '';
        const count = article.imageCount || 1;
        const angleHash = (article.id || '').split('').reduce((s, c) => s + c.charCodeAt(0), 0);
        const colorBg = ['#ffd6e0', '#d6e8ff', '#e3d6ff', '#fff0d6', '#d6ffe6', '#ffeaa7'][angleHash % 6];
        // v2.312 画手配图：有 image 的帖用图框（图回来后原地替换）
        const frame = (article.image && typeof CnImage !== 'undefined') ? CnImage.frameHtml('lofter', article, 'card', colorBg) : '';
        if (frame) return frame;
        const multiBadge = count > 1
            ? `<div class="lof-card-img-multi-badge">${count}</div>`
            : '';
        return `
            <div class="lof-card-img" style="background:${colorBg}">
                <svg viewBox="0 0 24 24" width="32" height="32" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" opacity="0.35"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>
                ${multiBadge}
            </div>
        `;
    },

    _resolveAuthorDisplay(article) {
        const npc = (AppState.data.weiboData?.fanFriends || []).find(f => f.id === article.authorNpcId);
        if (npc) {
            return {
                npcId: npc.id,   // 可玩性 TOP2：有真实 npc 才能点进作者主页，oneoff / 已注销都是 null
                name: npc.name || article.authorName || '匿名',
                avatarColor: npc.avatarColor || '#1abc9c',
                avatarLetter: ((npc.name || article.authorName || 'A') + '')[0]
            };
        }
        // v2.170.0 一次性作者（其他 IP 合集）：无 npc id 但有笔名 → 正常显示笔名
        if (!article.authorNpcId && article.authorName) {
            return {
                npcId: null,   // 一次性笔名不进名册、没有主页可看，保持不可点
                name: article.authorName,
                avatarColor: this._colorFromString(article.authorName),
                avatarLetter: (article.authorName + '')[0]
            };
        }
        // v2.141.0 作者已删号退圈：不再显示原名、统一「已注销作者」+ 灰头像
        return {
            npcId: null,
            name: I18n.t('lofter.deleted_author', '已注销作者'),
            avatarColor: '#bcbcc4',
            avatarLetter: '—'
        };
    },

    // ========== Phase 1c: 文章详情页 ==========

    openArticleDetail(articleId) {
        const ld = AppState.data.lofterData;
        if (!ld) return;
        const article = (ld.articles || []).find(a => a.id === articleId);
        if (!article) {
            Utils.showToast(I18n.t('lofter.toast_article_not_found', '文章不存在或已失效'));
            return;
        }

        // 进入详情：footprint 更新（去重 + 最近优先 + capped 200）
        this._recordFootprint(articleId);

        const author = this._resolveAuthorDisplay(article);
        const npc = (AppState.data.weiboData?.fanFriends || []).find(f => f.id === article.authorNpcId);
        const isFollowed = npc && (ld.followedAuthorIds || []).includes(npc.id);
        const isLiked = (ld.myLikedArticleIds || []).includes(articleId);
        const isFavorited = (ld.myFavoritedArticleIds || []).includes(articleId);
        const isReadLater = (ld.myReadLaterArticleIds || []).includes(articleId);

        // 评论树（v2.181.0 玩家评论落地：抽出 _buildCommentRenderList/_commentTreeOrEmptyHtml，供详情页初次渲染 + 评论区局部刷新共用）
        const allComments = this._buildCommentRenderList(article);
        const commentTreeHtml = this._commentTreeOrEmptyHtml(allComments);

        // 标签 chip
        const tagsHtml = (article.tags || []).map(t =>
            `<span class="lof-detail-tag-chip" data-tag="${this._escapeHtml(t)}">#${this._escapeHtml(t)}</span>`
        ).join('');

        // 合集悬浮卡
        const collection = article.collectionId
            ? (ld.collections || []).find(c => c.id === article.collectionId)
            : null;
        const collectionCardHtml = collection
            ? this._renderCollectionCardForDetail(collection, article)
            : '';

        // 正文段落
        const contentParagraphs = (article.content || '').split(/\n+/).filter(Boolean).map(p =>
            `<p class="lof-detail-paragraph">${this._escapeHtml(p)}</p>`
        ).join('');

        // long 类型不显示 summary（LLM 内部章节摘要、用户不可见、pixiv 同款）
        const summaryHtml = (article.summary && article.type !== 'long')
            ? `<div class="lof-detail-summary">${this._escapeHtml(article.summary)}</div>`
            : '';

        const titleHtml = article.title
            ? `<div class="lof-detail-title">${this._escapeHtml(article.title)}</div>`
            : '';

        const followBtnLabel = isFollowed
            ? I18n.t('lofter.btn_followed', '已关注')
            : I18n.t('lofter.btn_follow', '关注');
        const imageHtml = (article.image && typeof CnImage !== 'undefined') ? CnImage.frameHtml('lofter', article, 'detail') : '';

        const inner = `
            <div class="lof-detail-bar">
                <button class="lof-detail-back" id="lofDetailBack">‹</button>
                <div class="lof-detail-author-head"${npc ? ` data-npc-id="${npc.id}"` : ''}>
                    <div class="lof-detail-author-avatar" style="background:${author.avatarColor}">${author.avatarLetter}</div>
                    <span class="lof-detail-author-name">${this._escapeHtml(author.name)}</span>
                </div>
                ${npc ? `<button class="lof-detail-follow-btn ${isFollowed ? 'followed' : ''}" data-npc-id="${npc.id}">${followBtnLabel}</button>` : ''}
                <button class="lof-detail-share-btn" id="lofDetailShare" aria-label="share">
                    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><polyline points="16 6 12 2 8 6"/><line x1="12" y1="2" x2="12" y2="15"/></svg>
                </button>
                <button class="lof-detail-share-btn" id="lofDetailMore" aria-label="more">
                    <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>
                </button>
            </div>
            <div class="lof-detail-body">
                ${titleHtml}
                ${summaryHtml}
                ${imageHtml}<div class="lof-detail-content">${contentParagraphs}</div>
                ${tagsHtml ? `<div class="lof-detail-tags">${tagsHtml}</div>` : ''}
                <div class="lof-detail-edit-meta">
                    <span class="lof-detail-edit-time">${I18n.t('lofter.edited_at', '编辑于')} ${this._escapeHtml(article.editedAgoDisplay || '')}${article.editLocation ? ' · ' + this._escapeHtml(article.editLocation) : ''}</span>
                    <span class="lof-detail-edit-spacer"></span>
                    <span class="lof-detail-heat">${I18n.t('lofter.heat', '热度')} ${article.stats?.hearts || 0}</span>
                    <button class="lof-detail-fav-btn ${isFavorited ? 'favorited' : ''}" id="lofDetailFav">
                        <svg viewBox="0 0 24 24" width="14" height="14" fill="${isFavorited ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
                        <span>${isFavorited ? I18n.t('lofter.btn_favorited', '已收藏') : I18n.t('lofter.btn_favorite', '收藏')}</span>
                    </button>
                </div>
                ${collectionCardHtml}
                <div class="lof-detail-comment-section">
                    <div class="lof-detail-section-title">${I18n.t('lofter.detail_comments_title', '最新评论')} <span class="lof-detail-comment-count">(${allComments.length})</span></div>
                    <div class="lof-detail-comment-input-wrap">
                        <div class="lof-detail-comment-input-mock" id="lofCommentJumpToInput">${I18n.t('lofter.comment_placeholder', '来写评论~')}</div>
                    </div>
                    <div class="lof-comment-tree-wrap" id="lofCommentTreeWrap">${commentTreeHtml}</div>
                </div>
            </div>
            <button class="lof-detail-readlater-fab ${isReadLater ? 'active' : ''}" id="lofDetailReadLater" aria-label="read later">
                <svg viewBox="0 0 24 24" width="16" height="16" fill="${isReadLater ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>
                <span>${I18n.t('lofter.btn_read_later', '稍后再看')}</span>
            </button>
            <div class="lof-detail-bottom-bar">
                <div class="lof-detail-bottom-input-wrap">
                    <input type="text" class="lof-detail-bottom-input-real" id="lofCommentInputReal" maxlength="300" placeholder="${I18n.t('lofter.comment_placeholder', '来写评论~')}">
                    <button class="lof-detail-bottom-send" id="lofCommentSendBtn" aria-label="${I18n.t('lofter.comment_send', '发送')}" title="${I18n.t('lofter.comment_send', '发送')}">
                        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>
                    </button>
                </div>
                <button class="lof-detail-bottom-act ${isLiked ? 'liked' : ''}" id="lofDetailLikeBtn">
                    <svg viewBox="0 0 24 24" width="22" height="22" fill="${isLiked ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>
                    <span>${article.stats?.hearts || 0}</span>
                </button>
                <button class="lof-detail-bottom-act" id="lofDetailCommentBtn">
                    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
                    <span id="lofCommentCountBottom">${allComments.length}</span>
                </button>
            </div>
        `;

        const node = this._openSubScreen('lofArticleDetailSubScreen', inner);
        if (!node) return;
        node.dataset.articleId = articleId;   // 异步回调（评论刷新/回复落地）用它判断详情页是否还停在本文，防跨文章状态互串
        // 绑定事件
        document.getElementById('lofDetailBack').onclick = () => this._closeSubScreen('lofArticleDetailSubScreen');
        const followEl = node.querySelector('.lof-detail-follow-btn');
        if (followEl) {
            followEl.onclick = () => {
                this._toggleFollowAuthor(followEl.dataset.npcId);
                this._closeSubScreen('lofArticleDetailSubScreen');
                this.openArticleDetail(articleId);
            };
        }
        // 可玩性 TOP2：头部作者头像/名字点进主页（无 npc 时——oneoff 笔名 / 已注销作者——不绑，模板本来就没给 data-npc-id）
        const authorHeadEl = node.querySelector('.lof-detail-author-head[data-npc-id]');
        if (authorHeadEl) {
            authorHeadEl.onclick = () => this.openAuthorProfile(authorHeadEl.dataset.npcId);
        }
        // v2.171.0 不感兴趣：短文/长评删单篇；连载章节删整个合集（单删章节会断章、语义上是「弃这个坑」）
        const moreBtn = document.getElementById('lofDetailMore');
        if (moreBtn) moreBtn.onclick = () => {
            if (article.type === 'long' && article.collectionId) {
                if (!confirm(I18n.t('lofter.del_chapter_confirm', '这是连载合集的章节 — 不感兴趣将删除整个合集及全部章节。确定吗？'))) return;
                this._deleteCollection(article.collectionId);
                this._closeSubScreen('lofCollectionSubScreen');
            } else {
                if (!confirm(I18n.t('lofter.del_article_confirm', '不感兴趣：这篇内容将被删除、互动记录一并清除。确定吗？'))) return;
                this._deleteArticle(articleId);
            }
            this._closeSubScreen('lofArticleDetailSubScreen');
            this._closeSubScreen('lofTagDetailSubScreen');
            Utils.showToast(I18n.t('lofter.del_done', '已删除、不再展示'), 2500);
            this.render();
        };
        const shareBtn = document.getElementById('lofDetailShare');
        if (shareBtn) shareBtn.onclick = () => this._copyText(this._shareTextForArticle(article));
        const favBtn = document.getElementById('lofDetailFav');
        if (favBtn) favBtn.onclick = () => this._handleArticleFavorite(articleId);
        const likeBtn = document.getElementById('lofDetailLikeBtn');
        if (likeBtn) likeBtn.onclick = () => this._handleArticleLike(articleId);
        const commentBtn = document.getElementById('lofDetailCommentBtn');
        if (commentBtn) commentBtn.onclick = () => {
            const sec = node.querySelector('.lof-detail-comment-section');
            if (sec) sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
        };
        const readLaterBtn = document.getElementById('lofDetailReadLater');
        if (readLaterBtn) readLaterBtn.onclick = () => this._handleAddToReadLater(articleId);
        // v2.181.0 评论区玩家参与做实：顶部「来写评论~」跳到底部真输入框并聚焦（仿真态 → 真输入）
        const jumpToInput = document.getElementById('lofCommentJumpToInput');
        if (jumpToInput) jumpToInput.onclick = () => {
            const realInput = document.getElementById('lofCommentInputReal');
            if (realInput) {
                realInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
                realInput.focus();
            }
        };
        const commentInput = document.getElementById('lofCommentInputReal');
        const commentSendBtn = document.getElementById('lofCommentSendBtn');
        const submitComment = () => this._submitLofterComment(articleId);
        if (commentSendBtn) commentSendBtn.onclick = submitComment;
        if (commentInput) {
            commentInput.onkeydown = (e) => {
                if (e.key === 'Enter') { e.preventDefault(); submitComment(); }
            };
        }
        // 若这篇文章还有一条上次提交未完成的 NPC 回复在生成中（用户中途退出详情页又返回），恢复输入区禁用态
        if (this._commentPending && this._commentPending[articleId]) this._setCommentComposerPending(articleId, true);
        // tag chip click → 跳 tag 详情页（Phase 3b 已实装）
        node.querySelectorAll('.lof-detail-tag-chip').forEach(el => {
            el.onclick = () => {
                const tag = el.dataset.tag;
                if (tag) {
                    this._closeSubScreen('lofArticleDetailSubScreen');
                    this.openTagDetail(tag);
                }
            };
        });
        // 可玩性 TOP2：评论区博主头像/名字点进主页——绑在 wrap 容器上用事件委托，
        // 因为 _refreshArticleDetailComments 只替换 wrap 的 innerHTML（评论树局部刷新），
        // 委托监听挂在 wrap 本身上不会被那次替换冲掉，不用每次刷新后重新绑定。
        const commentTreeWrap = document.getElementById('lofCommentTreeWrap');
        if (commentTreeWrap) {
            commentTreeWrap.onclick = (e) => {
                // 心形：评论点赞（就地刷新评论树，不重开详情页）
                const likeEl = e.target.closest('.lof-comment-like');
                if (likeEl) {
                    const cRow = likeEl.closest('.lof-comment-row[data-comment-id]');
                    if (cRow && this._toggleCommentLike(articleId, cRow.dataset.commentId) !== null) {
                        this._refreshArticleDetailComments(articleId);
                    }
                    return;
                }
                // 只有头像和名字触发；点正文、时间、心形不跳
                if (!e.target.closest('.lof-comment-avatar, .lof-comment-name')) return;
                const row = e.target.closest('.lof-comment-row[data-npc-id]');
                if (row) this.openAuthorProfile(row.dataset.npcId);
            };
        }
    },

    // ========== 评论嵌套树渲染（仿微博 v2.72.6）==========

    _renderCommentTree(comments, sortBy = 'time') {
        const byId = new Map();
        const tops = [];
        comments.forEach(c => byId.set(c.id, Object.assign({}, c, { children: [] })));
        comments.forEach(c => {
            const node = byId.get(c.id);
            if (c.replyToCommentId && byId.has(c.replyToCommentId)) {
                byId.get(c.replyToCommentId).children.push(node);
            } else {
                tops.push(node);
            }
        });
        if (sortBy === 'hot') {
            tops.sort((a, b) => (b.likes || 0) - (a.likes || 0) || (b.createdAt || 0) - (a.createdAt || 0));
        } else {
            tops.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
        }
        tops.forEach(t => t.children.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0)));
        return tops.map(t => this._renderCommentNode(t, 0)).join('');
    },

    _renderCommentNode(node, depth) {
        const row = this._renderCommentRow(node, depth);
        if (!node.children || node.children.length === 0) return row;
        const childrenHtml = node.children.map(ch => this._renderCommentNode(ch, depth + 1)).join('');
        return row + `<div class="lof-comment-children">${childrenHtml}</div>`;
    },

    _renderCommentRow(comment, depth) {
        // v2.181.0 玩家自己的评论：from === 'me'，走「我的」资料昵称 + 固定强调色，不查 NPC 池
        const isMine = comment.from === 'me';
        const fan = (!isMine && comment.fromNpcId)
            ? (AppState.data.weiboData?.fanFriends || []).find(f => f.id === comment.fromNpcId)
            : null;
        // v2.305.0 有 npcId 却查不到人 = 已删号：博主回复显示「已注销作者」、不挂徽章（和文章头一致，不露原名）
        const goneAuthor = !isMine && comment.isOpReply && !!comment.fromNpcId && !fan;
        const name = isMine ? this._myNickname()
            : goneAuthor ? I18n.t('lofter.deleted_author', '已注销作者')
            : (fan?.name || comment.author || I18n.t('lofter.deleted_user', '已注销用户'));
        const colorBg = isMine ? '#1abc9c' : (fan?.avatarColor || this._colorFromString(name));
        const opBadge = (comment.isOpReply && !goneAuthor)
            ? `<span class="lof-comment-op-badge">${I18n.t('lofter.comment_op_badge', '博主')}</span>`
            : '';
        const isLoading = !!comment._loading;
        const rowCls = `lof-comment-row${isMine ? ' lof-comment-row-mine' : ''}${isLoading ? ' lof-comment-row-loading' : ''}`;
        // loading 占位（NPC 回复生成中）：只显示头像 + 名字 + 「……」，先不显示点赞/时间行（还没有真实 createdAt/likes）
        const footHtml = isLoading ? '' : `
                    <div class="lof-comment-foot">
                        <span class="lof-comment-time">${this._formatTime(comment.createdAt)}</span>
                        <span class="lof-comment-like${comment.liked ? ' liked' : ''}" role="button">
                            <svg viewBox="0 0 24 24" width="13" height="13" fill="${comment.liked ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>
                            ${comment.likes > 0 ? `<span>${comment.likes}</span>` : ''}
                        </span>
                    </div>`;
        return `
            <div class="${rowCls}" data-depth="${depth}"${comment.id ? ` data-comment-id="${this._escapeHtml(comment.id)}"` : ''}${fan ? ` data-npc-id="${fan.id}"` : ''}>
                <div class="lof-comment-avatar" style="background:${colorBg}">${(name || '?')[0]}</div>
                <div class="lof-comment-body">
                    <div class="lof-comment-head">
                        <span class="lof-comment-name">${this._escapeHtml(name)}</span>
                        ${opBadge}
                    </div>
                    <div class="lof-comment-text">${this._escapeHtml(comment.content)}</div>
                    ${footHtml}
                </div>
            </div>
        `;
    },

    _colorFromString(s) {
        const palette = ['#1abc9c', '#ff8e7c', '#5dd5c4', '#a78bfa', '#ff6b9d', '#62b6cb', '#f6c89f', '#b899f0'];
        let h = 0;
        for (let i = 0; i < (s || '').length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
        return palette[h % palette.length];
    },

    // ========== 玩家评论 + NPC 轻量回复（v2.181.0 可玩性 TOP1：Lofter 评论区玩家参与）==========

    // 玩家昵称：沿用「我的」tab 现有惯例（renderMe 同款读法，userProfile.nickname 目前项目里还没有编辑入口能写入、
    // 但读法保持和 renderMe 完全一致 —— 以后「编辑资料」接线后这里自动跟着生效，不用改）
    _myNickname() {
        const userProfile = AppState.data.userProfile || {};
        return userProfile.nickname || I18n.t('lofter.default_user_name', 'Perigee 用户');
    },

    // 原始 commentsList → _renderCommentTree 需要的渲染形状（详情页初次渲染 + 局部刷新共用、避免两处字段映射漂移）
    // from / _loading 是玩家评论 + NPC 回复新增字段；旧数据没有这两个字段时按 falsy 处理，不影响历史评论渲染
    _buildCommentRenderList(article) {
        // 清扫遗留 loading 占位：生成中途关 App 会把 _loading 占位落盘（saveData 防抖/退出兜底），
        // 重开后 _commentPending 已空 → 这些孤儿占位在此静默移除；生成在途时 pending=true 不会误伤
        if (Array.isArray(article.commentsList)
            && article.commentsList.some(c => c._loading)
            && !(this._commentPending && this._commentPending[article.id])) {
            article.commentsList = article.commentsList.filter(c => !c._loading);
            Utils.saveData();
        }
        return (article.commentsList || []).map(c => ({
            id: c.id,
            fromNpcId: c.npcId,
            author: c.author,
            content: c.content,
            createdAt: c.createdAt,
            likes: c.likes || 0,
            replyToCommentId: c.replyToCommentId || null,
            isOpReply: !!c.isOpReply,
            from: c.from || null,
            liked: !!c.id && this._isCommentLiked(article.id, c.id),
            _loading: !!c._loading
        }));
    },

    _commentTreeOrEmptyHtml(allComments) {
        return allComments.length > 0
            ? this._renderCommentTree(allComments, 'time')
            : `<div class="lof-detail-empty">${I18n.t('lofter.detail_no_comments', '还没有评论、来抢沙发吧')}</div>`;
    },

    // 评论区局部刷新：只重建评论树 + 计数，不重开整个详情页（重开会重置滚动位置、体验差）
    _refreshArticleDetailComments(articleId) {
        const node = document.getElementById('lofArticleDetailSubScreen');
        if (!node) return; // 详情页已经关闭（用户提交评论后又退出了）、静默跳过
        if (node.dataset.articleId !== articleId) return; // 详情页已切到别的文章、不能把本文的评论树刷进去
        const ld = AppState.data.lofterData;
        const article = ld && (ld.articles || []).find(a => a.id === articleId);
        if (!article) return;
        const allComments = this._buildCommentRenderList(article);
        const treeWrap = node.querySelector('#lofCommentTreeWrap');
        if (treeWrap) treeWrap.innerHTML = this._commentTreeOrEmptyHtml(allComments);
        const realCount = allComments.filter(c => !c._loading).length;   // v2.305.0 生成中的占位不算评论数
        const countTop = node.querySelector('.lof-detail-comment-count');
        if (countTop) countTop.textContent = `(${realCount})`;
        const countBottom = node.querySelector('#lofCommentCountBottom');
        if (countBottom) countBottom.textContent = String(realCount);
    },

    // 提交输入区禁用态（并发锁的可见反馈；元素可能已经随详情页关闭而不存在，逐个判空）
    _setCommentComposerPending(articleId, pending) {
        const node = document.getElementById('lofArticleDetailSubScreen');
        if (!node || node.dataset.articleId !== articleId) return; // 详情页已关/已切别的文章，禁用态不跨文章串
        const input = document.getElementById('lofCommentInputReal');
        const btn = document.getElementById('lofCommentSendBtn');
        if (input) input.disabled = pending;
        if (btn) btn.disabled = pending;
    },

    // 玩家提交评论：本地 push + 渲染是同步的，随后异步触发一次 NPC 作者轻量回复（全程含等待回复都算 pending，
    // 与 lofter 自己的 _genLock 惯例一致）。按 articleId 隔离 pending（不能用单一全局 flag，否则在 A 篇文章回复
    // 生成期间切去 B 篇文章会被误挡）。
    async _submitLofterComment(articleId) {
        this._commentPending = this._commentPending || {};
        if (this._commentPending[articleId]) return; // 并发锁：pending 期间去重，防连点/连按 Enter 双发
        const ld = AppState.data.lofterData;
        const article = ld && (ld.articles || []).find(a => a.id === articleId);
        if (!article) return;
        const input = document.getElementById('lofCommentInputReal');
        const text = (input?.value || '').trim();
        if (!text) return;

        this._commentPending[articleId] = true;
        this._setCommentComposerPending(articleId, true);
        try {
            const myComment = {
                id: 'lcm_' + this._uuid(),
                npcId: null,
                author: this._myNickname(),
                content: text.slice(0, 300),
                createdAt: Date.now(),
                likes: 0,
                replyToCommentId: null,
                isOpReply: false,
                from: 'me'
            };
            article.commentsList = article.commentsList || [];
            article.commentsList.push(myComment);
            article.stats = article.stats || {};
            article.stats.comments = (article.stats.comments || 0) + 1;
            if (input) input.value = '';
            Utils.saveData();
            this._refreshArticleDetailComments(articleId);

            await this._triggerLofterAuthorReply(articleId, myComment);
        } finally {
            this._commentPending[articleId] = false;
            this._setCommentComposerPending(articleId, false);
        }
    },

    // NPC 作者轻量异步回复：loading 占位 → 单次 LLM 调用 → 成功替换 / 失败静默移除（同微博 v2.177 私信模式）
    async _triggerLofterAuthorReply(articleId, myComment) {
        const ld = AppState.data.lofterData;
        let article = ld && (ld.articles || []).find(a => a.id === articleId);
        if (!article) return;
        const npc = article.authorNpcId
            ? (AppState.data.weiboData?.fanFriends || []).find(f => f.id === article.authorNpcId)
            : null;
        // 已注销作者不回复评论 —— 维持「已注销作者」的沉浸感，不能凭空复活回复
        if (article.authorNpcId && !npc) return;   // v2.305.0 有 id 却查不到人 = 已删号（文章上还留着原名，不能拿来回复）
        if (!npc && !article.authorName) return;

        const loadingReply = {
            id: 'lcm_' + this._uuid(),
            npcId: article.authorNpcId || null,
            author: npc?.name || article.authorName || null,
            content: '……',
            createdAt: Date.now(),
            likes: 0,
            replyToCommentId: myComment.id,
            isOpReply: true,
            _loading: true
        };
        article.commentsList.push(loadingReply);
        Utils.saveData();
        this._refreshArticleDetailComments(articleId);

        const replyText = await this._generateLofterCommentReply(npc, article, myComment.content).catch(() => null);

        // 数据可能已经变化（文章被「不感兴趣」删除等）、重新取一次
        article = (AppState.data.lofterData?.articles || []).find(a => a.id === articleId);
        if (!article) return;
        const idx = (article.commentsList || []).indexOf(loadingReply);
        if (idx === -1) return; // loading 占位对象已经不在列表里（数据已变化），静默放弃
        if (replyText) {
            article.commentsList[idx] = {
                id: loadingReply.id,
                npcId: loadingReply.npcId,
                author: loadingReply.author,
                content: replyText,
                createdAt: Date.now(),
                likes: 0,
                replyToCommentId: loadingReply.replyToCommentId,
                isOpReply: true
            };
            article.stats = article.stats || {};
            article.stats.comments = (article.stats.comments || 0) + 1;
        } else {
            article.commentsList.splice(idx, 1);
        }
        Utils.saveData();
        this._refreshArticleDetailComments(articleId);
    },

    // prompt：NPC 作者人设 + 自己这篇（标题/标签/正文摘录/所在合集）+ 玩家评论原文
    // 不塞具体网络梗词清单；语气按人设和账号类型来（v2.305.0 去掉「太太、语气亲切」的一刀切）
    _generateLofterCommentReply(npc, article, playerCommentText) {
        const typeLabel = npc ? this._writerTypeLabel(npc.type) : '';
        const authorDesc = npc
            ? `你是中文 lofter 平台的同人作者「${npc.name}」${typeLabel ? `（${typeLabel}）` : ''}。${npc.bio ? '简介：' + npc.bio + '。' : ''}${(Array.isArray(npc.contentTags) && npc.contentTags.length) ? '常写主题：' + npc.contentTags.join('、') + '。' : ''}${npc.writingStyle ? '你的写作风格：' + String(npc.writingStyle).slice(0, 80) + '。' : ''}`
            : `你是中文 lofter 平台的同人作者「${article.authorName}」。`;
        const titleLine = article.title ? `你发的这篇标题是《${article.title}》。` : '';
        const tagsLine = (article.tags && article.tags.length) ? `标签：${article.tags.join('、')}。` : '';
        const collection = article.collectionId
            ? (AppState.data.lofterData?.collections || []).find(c => c.id === article.collectionId)
            : null;
        const colLine = collection
            ? `这是你的连载合集「${collection.name}」的第 ${article.chapterNum || '?'} 章${collection.status === 'finished' ? '（合集正篇已完结）' : ''}。`
            : '';
        const body = String(article.content || '');
        const excerpt = article.synopsis
            ? `${article.synopsis}\n……\n${body.slice(-200)}`
            : body.slice(0, 380);
        const imgBrief = (typeof CnImage !== 'undefined') ? CnImage.briefOf(article) : '';
        const prompt = `${authorDesc}${titleLine}${tagsLine}${colLine}
你这篇写的内容（摘录）：
${excerpt}
${imgBrief ? `你这篇配的图画的是：${imgBrief}（不编这里没写的细节）\n` : ''}
一位读者在这篇下面留言：「${String(playerCommentText || '').slice(0, 200)}」
以你本人的身份回复这条评论：语气、冷热和长短按你的简介和账号类型来，可以接读者提到的具体内容；开头不要套固定的客套话。回复里不要把还没公开的剧情当成已经发生的事。
【铁律】必须使用简体中文输出。严禁繁体字、严禁日语、严禁英语整句。
直接输出回复文字、不要引号、不要 prefix。`;
        return this._callLLM(prompt).then(r => String(r || '').trim()
            .replace(/^[^\n：:]{1,20}[：:]\s*/, m => (npc && m.includes(npc.name)) || m.includes(article.authorName || '\u0000') ? '' : m)
            .replace(/^「([^「」]*)」$/, '$1').replace(/^"([^"]*)"$/, '$1').replace(/^“([^“”]*)”$/, '$1')
            .trim());
    },

    // ========== 合集悬浮卡（详情页用、Phase 3 collection schema 落地）==========

    _renderCollectionCardForDetail(collection, currentArticle) {
        // Phase 1c 时还没正式实现合集页（Phase 3）、这里先做骨架
        const ld = AppState.data.lofterData;
        const allInCol = (ld.articles || []).filter(a => a.collectionId === collection.id).sort((a, b) => (a.chapterNum || 0) - (b.chapterNum || 0));
        const totalCh = collection.chapterCount || allInCol.length;
        const curIdx = allInCol.findIndex(a => a.id === currentArticle.id);
        const prev = curIdx > 0 ? allInCol[curIdx - 1] : null;
        const next = curIdx >= 0 && curIdx < allInCol.length - 1 ? allInCol[curIdx + 1] : null;
        const emojiTagHtml = collection.emojiTag && collection.emojiTagCount
            ? `<span class="lof-collection-emoji-tag">${collection.emojiTagCount} ${I18n.t('lofter.emoji_tag_prefix', '人觉得')}${this._escapeHtml(collection.emojiTag)}</span>`
            : '';
        const isSubscribed = (ld.subscribedCollectionIds || []).includes(collection.id);

        return `
            <div class="lof-detail-collection-card">
                <div class="lof-collection-head">
                    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7h18M5 7v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7"/><path d="M9 3h6v4H9z"/></svg>
                    <span class="lof-collection-name">${this._escapeHtml(collection.name)}</span>
                    ${emojiTagHtml}
                    <button class="lof-collection-sub-btn ${isSubscribed ? 'subscribed' : ''}" onclick="Lofter._toggleSubscribeCollection('${collection.id}')">${isSubscribed ? I18n.t('lofter.btn_subscribed', '已订阅') : I18n.t('lofter.btn_subscribe_collection', '订阅合集')}</button>
                </div>
                <div class="lof-collection-nav">
                    <button class="lof-collection-prev" ${prev ? '' : 'disabled'} onclick="${prev ? `Lofter._closeSubScreen('lofArticleDetailSubScreen');Lofter.openArticleDetail('${prev.id}')` : ''}">${I18n.t('lofter.btn_prev_chapter', '上一篇')}</button>
                    <button class="lof-collection-toc" onclick="Lofter._closeSubScreen('lofArticleDetailSubScreen');Lofter.openCollectionPage('${collection.id}')">${I18n.t('lofter.btn_toc', '目录')} ${curIdx + 1}/${totalCh}</button>
                    <button class="lof-collection-next" ${next ? '' : 'disabled'} onclick="${next ? `Lofter._closeSubScreen('lofArticleDetailSubScreen');Lofter.openArticleDetail('${next.id}')` : ''}">${next ? I18n.t('lofter.btn_next_chapter', '下一篇') : I18n.t('lofter.btn_last_chapter', '已在末篇')}</button>
                </div>
            </div>
        `;
    },

    // ========== 互动 handlers ==========

    _recordFootprint(articleId) {
        const ld = AppState.data.lofterData;
        if (!ld) return;
        ld.myFootprintArticleIds = (ld.myFootprintArticleIds || []).filter(id => id !== articleId);
        ld.myFootprintArticleIds.unshift(articleId);
        if (ld.myFootprintArticleIds.length > 200) ld.myFootprintArticleIds = ld.myFootprintArticleIds.slice(0, 200);
        Utils.saveData();
    },

    // 文章点赞的数据切换（详情页底栏和卡片心形共用）；返回切换后是否已赞，文章不存在返回 null
    _toggleArticleLikeData(articleId) {
        const ld = AppState.data.lofterData;
        if (!ld) return null;
        ld.myLikedArticleIds = ld.myLikedArticleIds || [];
        const article = (ld.articles || []).find(a => a.id === articleId);
        if (!article) return null;
        article.stats = article.stats || { hearts: 0, favorites: 0, comments: 0 };
        const idx = ld.myLikedArticleIds.indexOf(articleId);
        let liked;
        if (idx >= 0) {
            ld.myLikedArticleIds.splice(idx, 1);
            article.stats.hearts = Math.max(0, (article.stats.hearts || 0) - 1);
            liked = false;
        } else {
            ld.myLikedArticleIds.push(articleId);
            article.stats.hearts = (article.stats.hearts || 0) + 1;
            // 累计陪伴值（用户对 tag 互动）
            ld.companionValues = ld.companionValues || {};
            (article.tags || []).forEach(t => {
                ld.companionValues[t] = (ld.companionValues[t] || 0) + 2;
            });
            liked = true;
        }
        Utils.saveData();
        return liked;
    },

    _handleArticleLike(articleId) {
        if (this._toggleArticleLikeData(articleId) === null) return;
        // 重渲染详情页
        this._closeSubScreen('lofArticleDetailSubScreen');
        this.openArticleDetail(articleId);
    },

    // 卡片右下角心形：直接点赞/取消，不进详情；就地改这一个心形（不重画列表、不丢滚动位置）
    _toggleCardLike(articleId, el) {
        const liked = this._toggleArticleLikeData(articleId);
        if (liked === null) return;
        if (!el) return;
        const article = (AppState.data.lofterData.articles || []).find(a => a.id === articleId);
        el.classList.toggle('liked', liked);
        const svg = el.querySelector && el.querySelector('svg');
        if (svg) svg.setAttribute('fill', liked ? 'currentColor' : 'none');
        const num = el.querySelector && el.querySelector('span');
        if (num) num.textContent = String(article?.stats?.hearts || 0);
    },

    // 评论点赞：心形能点、数字跟着变、状态存在 myLikedCommentIds（`文章id:评论id`）
    _commentLikeKey(articleId, commentId) {
        return `${articleId}:${commentId}`;
    },
    _isCommentLiked(articleId, commentId) {
        const ids = AppState.data.lofterData?.myLikedCommentIds;
        return Array.isArray(ids) && ids.includes(this._commentLikeKey(articleId, commentId));
    },
    _toggleCommentLike(articleId, commentId) {
        const ld = AppState.data.lofterData;
        if (!ld || !commentId) return null;
        const article = (ld.articles || []).find(a => a.id === articleId);
        const comment = article && (article.commentsList || []).find(c => c.id === commentId);
        if (!comment || comment._loading) return null;
        if (!Array.isArray(ld.myLikedCommentIds)) ld.myLikedCommentIds = [];
        const key = this._commentLikeKey(articleId, commentId);
        const idx = ld.myLikedCommentIds.indexOf(key);
        let liked;
        if (idx >= 0) {
            ld.myLikedCommentIds.splice(idx, 1);
            comment.likes = Math.max(0, (comment.likes || 0) - 1);
            liked = false;
        } else {
            ld.myLikedCommentIds.push(key);
            comment.likes = (comment.likes || 0) + 1;
            liked = true;
        }
        Utils.saveData();
        return liked;
    },

    _handleArticleFavorite(articleId) {
        const ld = AppState.data.lofterData;
        if (!ld) return;
        ld.myFavoritedArticleIds = ld.myFavoritedArticleIds || [];
        const article = (ld.articles || []).find(a => a.id === articleId);
        if (!article) return;
        article.stats = article.stats || { hearts: 0, favorites: 0, comments: 0 };
        const idx = ld.myFavoritedArticleIds.indexOf(articleId);
        if (idx >= 0) {
            ld.myFavoritedArticleIds.splice(idx, 1);
            article.stats.favorites = Math.max(0, article.stats.favorites - 1);
            Utils.showToast(I18n.t('lofter.toast_unfavorited', '已取消收藏'));
        } else {
            ld.myFavoritedArticleIds.push(articleId);
            article.stats.favorites++;
            (article.tags || []).forEach(t => {
                ld.companionValues[t] = (ld.companionValues[t] || 0) + 3;
            });
            Utils.showToast(I18n.t('lofter.toast_favorited', '✓ 已收藏、可在「我的收藏」查看'));
        }
        Utils.saveData();
        this._closeSubScreen('lofArticleDetailSubScreen');
        this.openArticleDetail(articleId);
    },

    _handleAddToReadLater(articleId) {
        const ld = AppState.data.lofterData;
        if (!ld) return;
        ld.myReadLaterArticleIds = ld.myReadLaterArticleIds || [];
        const idx = ld.myReadLaterArticleIds.indexOf(articleId);
        if (idx >= 0) {
            ld.myReadLaterArticleIds.splice(idx, 1);
            Utils.showToast(I18n.t('lofter.toast_unreadlater', '已从稍后再看移除'));
        } else {
            ld.myReadLaterArticleIds.push(articleId);
            Utils.showToast(I18n.t('lofter.toast_readlater', '✓ 已加入稍后再看'));
        }
        Utils.saveData();
        this._closeSubScreen('lofArticleDetailSubScreen');
        this.openArticleDetail(articleId);
    },

    _toggleFollowAuthor(npcId) {
        const ld = AppState.data.lofterData;
        if (!ld) return;
        ld.followedAuthorIds = ld.followedAuthorIds || [];
        const idx = ld.followedAuthorIds.indexOf(npcId);
        if (idx >= 0) {
            ld.followedAuthorIds.splice(idx, 1);
            Utils.showToast(I18n.t('lofter.toast_unfollowed_author', '已取消关注'));
        } else {
            ld.followedAuthorIds.push(npcId);
            Utils.showToast(I18n.t('lofter.toast_followed_author', '✓ 已关注'));
        }
        Utils.saveData();
    },

    // ========== 可玩性 TOP2：作者主页（纯渲染、零 LLM）==========
    // 入口统一走这里：feed 卡作者区 / 详情页头像 / 关注 tab 更新头像 / tag 详情"我圈太太" / 合集页作者区 / 评论区博主头像。
    // 一次性笔名作者（authorNpcId 为空、见 v2.170.0）不进 weiboData.fanFriends 名册、也没有 bio/文风可看，
    // 沿用现状不给主页入口（跟"关注"按钮一样，凡是 !author.id 的地方都不出现可点入口）。

    // 卡片作者区点击统一绑定：card 本身已经绑了"点卡进详情"，这里补一个更靠前的作者区点击、
    // stopPropagation 防止同时触发卡片的详情跳转。_renderArticleCard 4 处消费点（首页/关注 feed/tag 详情/本页自己）共用。
    _bindCardAuthorClicks(root) {
        if (!root) return;
        root.querySelectorAll('.lof-card-author[data-npc-id]').forEach(el => {
            el.onclick = (e) => {
                e.stopPropagation();
                this.openAuthorProfile(el.dataset.npcId);
            };
        });
    },

    openAuthorProfile(npcId) {
        const npc = (AppState.data.weiboData?.fanFriends || []).find(f => f.id === npcId);
        if (!npc) {
            Utils.showToast(I18n.t('lofter.toast_author_profile_not_found', '这位太太的账号已经找不到了'));
            return;
        }
        this._renderAuthorProfile(npc);
    },

    _renderAuthorProfile(npc) {
        const ld = AppState.data.lofterData;
        const isFollowed = (ld?.followedAuthorIds || []).includes(npc.id);
        const articles = (ld?.articles || [])
            .filter(a => a.authorNpcId === npc.id)
            .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

        const bioHtml = npc.bio
            ? `<div class="lof-authp-bio">${this._escapeHtml(npc.bio)}</div>`
            : `<div class="lof-authp-bio lof-authp-bio-empty">${I18n.t('lofter.authp_bio_empty', '这个人很懒、什么都没写')}</div>`;
        const tagsHtml = (npc.contentTags || []).length > 0
            ? `<div class="lof-authp-tags">${npc.contentTags.slice(0, 6).map(t => `<span class="lof-authp-tag-chip">${this._escapeHtml(t)}</span>`).join('')}</div>`
            : '';
        const styleHtml = npc.writingStyle
            ? `<div class="lof-authp-style"><span class="lof-authp-style-label">${I18n.t('lofter.authp_style_label', '文风')}</span>${this._escapeHtml(String(npc.writingStyle).slice(0, 60))}</div>`
            : '';

        const inner = `
            <div class="lof-sub-bar">
                <button class="lof-sub-back" id="lofAuthPBack">‹</button>
                <div class="lof-sub-title">${I18n.t('lofter.authp_title', '太太主页')}</div>
                <span></span>
            </div>
            <div class="lof-authp-head">
                <div class="lof-authp-avatar" style="background:${npc.avatarColor || this._colorFromString(npc.name || '')}">${this._escapeHtml((npc.name || '?')[0])}</div>
                <div class="lof-authp-info">
                    <div class="lof-authp-name-row">
                        <span class="lof-authp-name">${this._escapeHtml(npc.name || '?')}</span>
                        <button class="lof-detail-follow-btn ${isFollowed ? 'followed' : ''}" id="lofAuthPFollow">${isFollowed ? I18n.t('lofter.btn_followed', '已关注') : I18n.t('lofter.btn_follow', '关注')}</button>
                    </div>
                    ${bioHtml}
                    ${tagsHtml}
                    ${styleHtml}
                    <div class="lof-authp-count">${I18n.t('lofter.article_count', { n: articles.length })}</div>
                </div>
            </div>
            <div class="lof-authp-body" id="lofAuthPBody">
                <div class="lof-feed-wrap">${this._renderAuthorProfileFeed(articles)}</div>
            </div>
        `;

        const node = this._openSubScreen('lofAuthorProfileSubScreen', inner);
        if (!node) return;
        document.getElementById('lofAuthPBack').onclick = () => this._closeSubScreen('lofAuthorProfileSubScreen');
        const followBtn = document.getElementById('lofAuthPFollow');
        if (followBtn) {
            // 就地刷新：不重开整个 subScreen（会丢文章流滚动位置），只切按钮态
            followBtn.onclick = () => {
                this._toggleFollowAuthor(npc.id);
                const nowFollowed = (AppState.data.lofterData?.followedAuthorIds || []).includes(npc.id);
                followBtn.classList.toggle('followed', nowFollowed);
                followBtn.textContent = nowFollowed ? I18n.t('lofter.btn_followed', '已关注') : I18n.t('lofter.btn_follow', '关注');
            };
        }
        node.querySelectorAll('.lof-card').forEach(card => {
            card.onclick = (e) => {
                if (e.target.closest('button, a')) return;
                const id = card.dataset.articleId;
                if (id) this.openArticleDetail(id);
            };
        });
        this._bindCardAuthorClicks(node);   // 主页文章流里卡片自己的作者区点了还是原地刷新本页（同一 npc），无害
    },

    _renderAuthorProfileFeed(articles) {
        if (articles.length === 0) {
            return `<div class="lof-empty"><div class="lof-empty-text">${I18n.t('lofter.authp_empty', '这位太太还没有发布过文章')}</div></div>`;
        }
        // 双栏瀑布流，和发现页/关注页同款切分
        const left = [];
        const right = [];
        articles.forEach((a, i) => (i % 2 === 0 ? left : right).push(a));
        return `
            <div class="lof-feed">
                <div class="lof-col">${left.map(a => this._renderArticleCard(a)).join('')}</div>
                <div class="lof-col">${right.map(a => this._renderArticleCard(a)).join('')}</div>
            </div>
        `;
    },

    _toggleSubscribeCollection(collectionId) {
        const ld = AppState.data.lofterData;
        if (!ld) return;
        ld.subscribedCollectionIds = ld.subscribedCollectionIds || [];
        const idx = ld.subscribedCollectionIds.indexOf(collectionId);
        if (idx >= 0) {
            ld.subscribedCollectionIds.splice(idx, 1);
            if (ld.subscribedCollectionAt && typeof ld.subscribedCollectionAt === 'object') delete ld.subscribedCollectionAt[collectionId];
            Utils.showToast(I18n.t('lofter.toast_unsubscribed_collection', '已取消订阅合集'));
        } else {
            ld.subscribedCollectionIds.push(collectionId);
            if (!ld.subscribedCollectionAt || typeof ld.subscribedCollectionAt !== 'object') ld.subscribedCollectionAt = {};
            ld.subscribedCollectionAt[collectionId] = Date.now();   // 通知只列订阅之后的新章
            Utils.showToast(I18n.t('lofter.toast_subscribed_collection', '✓ 已订阅合集'));
        }
        Utils.saveData();
    },

    // ========== Phase 1+ 占位（renderFollow / renderMe）==========
    // ========== 关注 tab（Phase 3a）==========
    renderFollow() {
        const body = document.getElementById('lofter-body');
        if (!body) return;
        const sub = this._followSubTab || 'following';
        if (sub === 'following') body.innerHTML = this._renderFollowingFeed();
        else body.innerHTML = this._renderSubscribedList();

        // 绑定卡片点击进详情
        body.querySelectorAll('.lof-card').forEach(card => {
            card.onclick = (e) => {
                if (e.target.closest('button, a')) return;
                const articleId = card.dataset.articleId;
                if (articleId) this.openArticleDetail(articleId);
            };
        });
        this._bindCardAuthorClicks(body);   // 可玩性 TOP2：作者头像/名字点进主页
        // 绑定 tag chip 进 tag 详情（Phase 3b 实现）
        body.querySelectorAll('.lof-sub-tag-row').forEach(row => {
            row.onclick = () => {
                const tag = row.dataset.tag;
                if (tag) this.openTagDetail(tag);
            };
        });
        // 绑定合集 click（Phase 3c）
        body.querySelectorAll('.lof-sub-col-row').forEach(row => {
            row.onclick = () => {
                const id = row.dataset.colId;
                if (id) this.openCollectionPage(id);
            };
        });
        // 头像 click → 作者主页（可玩性 TOP2 落地，_renderFollowingFeed 里已经给每个头像标了 data-npc-id）
        // 绑在整个 wrap（头像+昵称）上，不只是圆头像——不然名字那行会显示手型光标却点不动，变成假死点击
        body.querySelectorAll('.lof-update-avatar-wrap').forEach(wrap => {
            const npcId = wrap.querySelector('.lof-update-avatar')?.dataset.npcId;
            if (!npcId) return;
            wrap.onclick = () => this.openAuthorProfile(npcId);
        });
        // 筛选 chip 切换
        body.querySelectorAll('.lof-sub-filter-chip').forEach(c => {
            c.onclick = () => {
                const sel = c.dataset.filter;
                if (sel === 'food' || sel === 'super') {
                    Utils.showToast(I18n.t('lofter.toast_filter_coming_soon', '该筛选 Phase 4 上线'));
                    return;
                }
                if (sel === 'all') {
                    this._openAllTags();
                    return;
                }
                this._subscribedFilter = sel;
                this.renderFollow();
            };
        });
    },

    // 关注子 tab：正在更新头像横滚 + 信息流
    _renderFollowingFeed() {
        const ld = AppState.data.lofterData;
        const followedIds = ld?.followedAuthorIds || [];
        const allFans = AppState.data.weiboData?.fanFriends || [];
        const followedAuthors = followedIds
            .map(id => allFans.find(f => f.id === id))
            .filter(Boolean);

        if (followedAuthors.length === 0) {
            return `
                <div class="lof-empty">
                    <div class="lof-empty-text">${I18n.t('lofter.follow_empty', '还没有关注任何太太、去发现页找你喜欢的')}</div>
                    <button class="lof-refresh-btn" onclick="Lofter.switchTab('home')">${I18n.t('lofter.btn_go_discover', '去发现')}</button>
                </div>
            `;
        }

        // 头像 row：按各 author 最近发文时间排（近 7 天有发文的、带粉红更新点）
        const articleByAuthor = new Map();
        (ld.articles || []).forEach(a => {
            if (!a.authorNpcId) return;
            const arr = articleByAuthor.get(a.authorNpcId) || [];
            arr.push(a);
            articleByAuthor.set(a.authorNpcId, arr);
        });
        const sevenDaysAgo = Date.now() - 7 * 86400_000;
        const sortedAuthors = followedAuthors.slice().sort((a, b) => {
            const aLatest = (articleByAuthor.get(a.id) || [])[0]?.createdAt || 0;
            const bLatest = (articleByAuthor.get(b.id) || [])[0]?.createdAt || 0;
            return bLatest - aLatest;
        });

        const avatarRow = `
            <div class="lof-update-row">
                ${sortedAuthors.map(a => {
                    const latest = (articleByAuthor.get(a.id) || [])[0];
                    const hasUpdate = latest && (latest.createdAt || 0) > sevenDaysAgo;
                    return `
                        <div class="lof-update-avatar-wrap">
                            <div class="lof-update-avatar" style="background:${a.avatarColor || '#1abc9c'}" data-npc-id="${a.id}">
                                ${this._escapeHtml((a.name || '?')[0])}
                                ${hasUpdate ? '<span class="lof-update-dot"></span>' : ''}
                            </div>
                            <div class="lof-update-name">${this._escapeHtml((a.name || '').slice(0, 4))}${(a.name || '').length > 4 ? '…' : ''}</div>
                        </div>
                    `;
                }).join('')}
            </div>
        `;

        // 信息流：followedAuthors 的最近 articles（聚合、按 createdAt desc）
        const articles = followedAuthors
            .flatMap(a => articleByAuthor.get(a.id) || [])
            .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
            .slice(0, 30);

        const feedHtml = articles.length > 0
            ? `<div class="lof-follow-feed">${articles.map(a => this._renderArticleCard(a)).join('')}</div>`
            : `<div class="lof-empty"><div class="lof-empty-text">${I18n.t('lofter.follow_no_recent', '关注的太太们最近没发文')}</div></div>`;

        return avatarRow + feedHtml;
    },

    // 订阅子 tab：标签 / 合集 / 粮单 / 高级粉丝 / 全部标签
    _renderSubscribedList() {
        const ld = AppState.data.lofterData;
        const filter = this._subscribedFilter || 'tags';
        const collectionCount = (ld?.subscribedCollectionIds || []).length;

        const chipsHtml = `
            <div class="lof-sub-filters">
                <button class="lof-sub-filter-chip ${filter === 'tags' ? 'active' : ''}" data-filter="tags">${I18n.t('lofter.filter_tags', '标签')}</button>
                <button class="lof-sub-filter-chip ${filter === 'collections' ? 'active' : ''}" data-filter="collections">${I18n.t('lofter.filter_collections', '合集')}${collectionCount > 0 ? `<span class="lof-chip-num-badge">${collectionCount}</span>` : ''}</button>
                <button class="lof-sub-filter-chip" data-filter="food">${I18n.t('lofter.filter_food_list', '粮单')}</button>
                <button class="lof-sub-filter-chip" data-filter="super">${I18n.t('lofter.filter_super_fan', '高级粉丝')}</button>
                <button class="lof-sub-filter-chip" data-filter="all">${I18n.t('lofter.filter_all_tags', '全部标签')} ›</button>
            </div>
        `;

        let listHtml = '';
        if (filter === 'tags') {
            const tags = ld?.subscribedTags || [];
            if (tags.length === 0) {
                listHtml = `<div class="lof-empty"><div class="lof-empty-text">${I18n.t('lofter.sub_tags_empty', '还没有订阅标签、在 tag 详情页点订阅')}</div></div>`;
            } else {
                listHtml = `<div class="lof-sub-list">${tags.map(t => this._renderSubscribedTagRow(t)).join('')}</div>`;
            }
        } else if (filter === 'collections') {
            const colIds = ld?.subscribedCollectionIds || [];
            const cols = colIds.map(id => (ld.collections || []).find(c => c.id === id)).filter(Boolean);
            if (cols.length === 0) {
                listHtml = `<div class="lof-empty"><div class="lof-empty-text">${I18n.t('lofter.sub_cols_empty', '还没有订阅合集、在合集页点订阅')}</div></div>`;
            } else {
                listHtml = `<div class="lof-sub-list">${cols.map(c => this._renderSubscribedColRow(c)).join('')}</div>`;
            }
        }

        return chipsHtml + listHtml;
    },

    // v2.73.8: tag 信息统一缓存 helper —— 订阅卡 / tag 详情页 / 任何 render 入口共用同一份缓存
    // 之前 _renderSubscribedTagRow 和 renderTagDetail 各自走 Math.random、订阅卡显示一个数、点进去显示另一个数
    // 现在统一走 hotTagInfo：首次访问就写入并 saveData、后续 render 直接读
    _ensureTagInfo(tagName) {
        const ld = AppState.data.lofterData;
        if (!ld.hotTagInfo) ld.hotTagInfo = {};
        if (!ld.hotTagInfo[tagName]) {
            ld.hotTagInfo[tagName] = {
                browseCount: Math.floor(50000 + Math.random() * 200000),
                participation: Math.floor(1000 + Math.random() * 10000),
                atmosphere: '评论友好' // v2.73.8: i18n 黑名单 — 不走 I18n.t（存储字段永远存中文字面量）
            };
            Utils.saveData();
        }
        return ld.hotTagInfo[tagName];
    },

    _renderSubscribedTagRow(tagName) {
        const ld = AppState.data.lofterData;
        // 找该 tag 下热度最高的一条 article 作为代表
        const articles = (ld?.articles || []).filter(a => (a.tags || []).includes(tagName));
        const top = articles.sort((a, b) => (b.stats?.hearts || 0) - (a.stats?.hearts || 0))[0];
        // v2.73.8: 走统一缓存 helper、避免订阅卡 vs tag 详情页两次 Math.random 数字不一致
        const tagInfo = this._ensureTagInfo(tagName);
        const browseStr = tagInfo.browseCount >= 10000
            ? Math.round(tagInfo.browseCount / 1000) / 10 + '万'
            : tagInfo.browseCount;

        return `
            <div class="lof-sub-tag-row" data-tag="${this._escapeHtml(tagName)}">
                <div class="lof-sub-tag-head">
                    <span class="lof-sub-tag-name"># ${this._escapeHtml(tagName)}</span>
                    <span class="lof-sub-tag-count">+${browseStr}</span>
                    <span class="lof-sub-tag-arrow">›</span>
                </div>
                ${top ? `
                    <div class="lof-sub-tag-preview">
                        <div class="lof-sub-tag-preview-title">${this._escapeHtml(top.title || (top.content || '').slice(0, 40))}</div>
                        <div class="lof-sub-tag-preview-meta">
                            <span class="lof-sub-tag-trend">${I18n.t('lofter.tag_subscription_rising', '订阅数飙升')}</span>
                            <span>${top.stats?.hearts || 0} ${I18n.t('lofter.heat', '热度')}</span>
                        </div>
                    </div>
                ` : ''}
            </div>
        `;
    },

    _renderSubscribedColRow(collection) {
        return `
            <div class="lof-sub-col-row" data-col-id="${this._escapeHtml(collection.id)}">
                <div class="lof-sub-col-cover" style="background:${collection.coverColor || '#1abc9c'}">${this._escapeHtml((collection.name || '?')[0])}</div>
                <div class="lof-sub-col-meta">
                    <div class="lof-sub-col-name">${this._escapeHtml(collection.name || '')}</div>
                    <div class="lof-sub-col-stats">${I18n.t('lofter.collection_n_chapters', { n: collection.chapterCount || 0 })}${collection.emojiTag ? ' · ' + this._escapeHtml(collection.emojiTag) : ''}</div>
                </div>
                <div class="lof-sub-tag-arrow">›</div>
            </div>
        `;
    },

    _toggleSubscribeTag(tagName) {
        const ld = AppState.data.lofterData;
        if (!ld) return;
        ld.subscribedTags = ld.subscribedTags || [];
        const idx = ld.subscribedTags.indexOf(tagName);
        if (idx >= 0) {
            ld.subscribedTags.splice(idx, 1);
            Utils.showToast(I18n.t('lofter.toast_unsubscribed_tag', '已取消订阅标签'));
        } else {
            ld.subscribedTags.push(tagName);
            Utils.showToast(I18n.t('lofter.toast_subscribed_tag', '✓ 已订阅标签'));
        }
        Utils.saveData();
    },

    // ========== Phase 3b: Tag 详情页 ==========

    openTagDetail(tagName) {
        if (!tagName) return;
        this._currentTag = tagName;
        this._tagDetailSubTab = this._tagDetailSubTab || 'hot';
        this._tagDetailFilter = this._tagDetailFilter || 'weekly';

        const ld = AppState.data.lofterData;
        if (!ld) return;

        // 累计陪伴值（每次进入 +1）
        ld.companionValues = ld.companionValues || {};
        ld.companionValues[tagName] = (ld.companionValues[tagName] || 0) + 1;
        Utils.saveData();

        // D3：内容不够时不再自动补文，页面上给一个按钮、用户点了才生成（_seedTagByUser）
        this._renderTagDetail(tagName);
    },

    _renderTagDetail(tagName) {
        const ld = AppState.data.lofterData;
        if (!ld) return;
        const subTab = this._tagDetailSubTab || 'hot';
        const filter = this._tagDetailFilter || 'weekly';
        // v2.73.8: 走统一缓存 helper（订阅卡 / tag 详情 / 任何 render 入口共用同一份缓存）
        const tagInfo = this._ensureTagInfo(tagName);
        const browseCount = tagInfo.browseCount;
        const participation = tagInfo.participation;
        const atmosphere = tagInfo.atmosphere;
        const isSubscribed = (ld.subscribedTags || []).includes(tagName);
        const companion = ld.companionValues[tagName] || 0;

        // 我圈太太：关注的作者中、在此 tag 发过文的
        const fans = AppState.data.weiboData?.fanFriends || [];
        const followedSet = new Set(ld.followedAuthorIds || []);
        const myAuthorsInTag = (ld.articles || [])
            .filter(a => (a.tags || []).includes(tagName) && followedSet.has(a.authorNpcId))
            .map(a => fans.find(f => f.id === a.authorNpcId))
            .filter(Boolean);
        const myAuthorsUniq = [...new Map(myAuthorsInTag.map(a => [a.id, a])).values()].slice(0, 4);
        // 整块可点 → 这个标签下的作者列表（_openTagAuthors）；小头像仍直接进各自主页
        const myAuthorsBlock = myAuthorsUniq.length > 0
            ? `<div class="lof-tag-my-authors" id="lofTagMyAuthors">
                <div class="lof-tag-my-authors-avatars">
                    ${myAuthorsUniq.map(a => `<div class="lof-tag-author-mini" data-npc-id="${a.id}" style="background:${a.avatarColor || '#1abc9c'}">${this._escapeHtml((a.name || '?')[0])}</div>`).join('')}
                </div>
                <div class="lof-tag-my-authors-label">${I18n.t('lofter.tag_my_authors', '我圈太太')}</div>
            </div>`
            : `<div class="lof-tag-my-authors lof-tag-no-authors" id="lofTagMyAuthors">
                <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" opacity="0.3"><circle cx="12" cy="8" r="4"/><path d="M4 22c0-4 4-6 8-6s8 2 8 6"/></svg>
                <div class="lof-tag-my-authors-label">${I18n.t('lofter.tag_my_authors', '我圈太太')}</div>
            </div>`;


        // 子 tab 内容
        const subTabHtml = `
            <div class="lof-tag-subtabs">
                <button class="lof-tag-subtab ${subTab === 'discover' ? 'active' : ''}" data-sub="discover">${I18n.t('lofter.tagsub_discover', '发现')}</button>
                <button class="lof-tag-subtab ${subTab === 'newest' ? 'active' : ''}" data-sub="newest">${I18n.t('lofter.tagsub_newest', '最新')}</button>
                <button class="lof-tag-subtab ${subTab === 'hot' ? 'active' : ''}" data-sub="hot">${I18n.t('lofter.tagsub_hot', '最热')}</button>
                <button class="lof-tag-subtab ${subTab === 'dynamic' ? 'active' : ''}" data-sub="dynamic">${I18n.t('lofter.tagsub_dynamic', '动态')}</button>
            </div>
        `;

        const filterChipsHtml = subTab === 'hot'
            ? `<div class="lof-tag-filters">
                <button class="lof-tag-filter-chip ${filter === 'all' ? 'active' : ''}" data-filter="all">${I18n.t('lofter.filter_all', '全部')}</button>
                <button class="lof-tag-filter-chip ${filter === 'daily' ? 'active' : ''}" data-filter="daily">${I18n.t('lofter.filter_daily', '日榜')}</button>
                <button class="lof-tag-filter-chip ${filter === 'weekly' ? 'active' : ''}" data-filter="weekly">${I18n.t('lofter.filter_weekly', '周榜')}</button>
                <button class="lof-tag-filter-chip ${filter === 'monthly' ? 'active' : ''}" data-filter="monthly">${I18n.t('lofter.filter_monthly', '月榜')}</button>
            </div>`
            : subTab === 'newest'
            ? `<div class="lof-tag-filters">
                <button class="lof-tag-filter-chip lof-tag-filter-chip-static active">${I18n.t('lofter.filter_newest_release', '最新发布')}</button>
                <button class="lof-tag-filter-chip lof-tag-filter-chip-static">${I18n.t('lofter.filter_img_text', '图/文')}</button>
                <button class="lof-tag-filter-chip lof-tag-filter-chip-static">${I18n.t('lofter.filter_time', '时间')}</button>
                <button class="lof-tag-filter-chip lof-tag-filter-chip-static">${I18n.t('lofter.filter_read_history', '阅读记录')}</button>
            </div>`
            : '';

        // 文章列表：按 subTab 排序
        const filteredArticles = this._getTagDetailArticles(tagName, subTab, filter);
        // D3：这个标签下文章不到 5 篇（其他 IP 标签除外）→ 给一个按钮，用户点了才补文
        const totalInTag = (ld.articles || []).filter(a => (a.tags || []).includes(tagName)).length;
        const canSeed = totalInTag < 5 && !this._isOtherIPTag(tagName);
        const seeding = Utils.isLocked(this._tagSeedLockKey(tagName));
        const seedBtnHtml = canSeed
            ? `<button class="lof-refresh-btn lof-tag-seed-btn" id="lofTagSeedBtn" ${seeding ? 'disabled' : ''}>${seeding
                ? I18n.t('lofter.tag_seed_btn_busy', '太太们正在写…')
                : I18n.t('lofter.tag_seed_btn', '让太太们写几篇')}</button>`
            : '';
        let listHtml;
        if (filteredArticles.length === 0) {
            listHtml = `<div class="lof-empty">
                <div class="lof-empty-text">${I18n.t('lofter.tag_empty_static', '这个 tag 下还没有内容')}</div>
                ${seedBtnHtml}
            </div>`;
        } else {
            const left = [];
            const right = [];
            filteredArticles.forEach((a, i) => (i % 2 === 0 ? left : right).push(a));
            listHtml = `<div class="lof-feed lof-tag-feed">
                <div class="lof-col">${left.map(a => this._renderArticleCard(a)).join('')}</div>
                <div class="lof-col">${right.map(a => this._renderArticleCard(a)).join('')}</div>
            </div>${seedBtnHtml ? `<div class="lof-tag-seed-more">${seedBtnHtml}</div>` : ''}`;
        }

        const inner = `
            <div class="lof-tag-bar">
                <button class="lof-sub-back" id="lofTagBack">‹</button>
                <div class="lof-tag-search-mock">
                    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
                    <span>${I18n.t('lofter.tag_search_placeholder', '圈内搜 | 搜作品、搜合集、搜...')}</span>
                </div>
                <button class="lof-tag-sub-btn ${isSubscribed ? 'subscribed' : ''}" id="lofTagSubBtn">${isSubscribed ? I18n.t('lofter.btn_subscribed', '已订阅') : I18n.t('lofter.btn_subscribe_tag', '订阅')}</button>
                <button class="lof-tag-share" id="lofTagShare" aria-label="share">
                    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><polyline points="16 6 12 2 8 6"/><line x1="12" y1="2" x2="12" y2="15"/></svg>
                </button>
            </div>
            <div class="lof-tag-head">
                <div class="lof-tag-head-row">
                    <div class="lof-tag-title-wrap">
                        <div class="lof-tag-title"># ${this._escapeHtml(tagName)}</div>
                        <div class="lof-tag-stats">${this._formatNumber(browseCount)} ${I18n.t('lofter.tag_browses', '浏览量')} · ${this._formatNumber(participation)} ${I18n.t('lofter.tag_participation', '参与')}</div>
                        <div class="lof-tag-atmosphere"><span class="lof-tag-atmos-chip"><svg viewBox="0 0 24 24" width="11" height="11" fill="currentColor" style="margin-right:3px;"><circle cx="12" cy="12" r="10"/></svg>${this._escapeHtml(atmosphere)}</span></div>
                    </div>
                    <div class="lof-tag-companion">
                        <div class="lof-tag-companion-num">${companion}</div>
                        <div class="lof-tag-companion-label">${I18n.t('lofter.tag_my_companion', '我的陪伴值')}</div>
                    </div>
                </div>
                <div class="lof-tag-entries">
                    ${myAuthorsBlock}
                    <button class="lof-tag-col-entry" id="lofTagColEntry">
                        <svg viewBox="0 0 24 24" width="24" height="24" fill="#36b8d8"><rect x="3" y="5" width="18" height="14" rx="2"/></svg>
                        <div class="lof-tag-col-entry-label">${I18n.t('lofter.tag_collection_food_list', '合集粮单')}</div>
                    </button>
                </div>
            </div>
            ${subTabHtml}
            ${filterChipsHtml}
            <div class="lof-tag-body">
                ${listHtml}
            </div>
        `;

        const node = this._openSubScreen('lofTagDetailSubScreen', inner);
        if (node) node.dataset.tagName = tagName;   // v2.305.0 补文回来时只刷新还停在这个 tag 的页面
        if (!node) return;
        document.getElementById('lofTagBack').onclick = () => this._closeSubScreen('lofTagDetailSubScreen');
        document.getElementById('lofTagSubBtn').onclick = () => {
            this._toggleSubscribeTag(tagName);
            this._closeSubScreen('lofTagDetailSubScreen');
            this.openTagDetail(tagName);
        };
        node.querySelectorAll('.lof-tag-subtab').forEach(btn => {
            btn.onclick = () => {
                this._tagDetailSubTab = btn.dataset.sub;
                this._closeSubScreen('lofTagDetailSubScreen');
                this._renderTagDetail(tagName);
            };
        });
        // 只绑带 data-filter 的榜单按钮；「最新」下那排静态按钮没有 data-filter，不绑定、不改状态
        node.querySelectorAll('.lof-tag-filter-chip[data-filter]').forEach(btn => {
            btn.onclick = () => {
                const f = btn.dataset.filter;
                this._tagDetailFilter = f;
                this._closeSubScreen('lofTagDetailSubScreen');
                this._renderTagDetail(tagName);
            };
        });
        node.querySelectorAll('.lof-card').forEach(card => {
            card.onclick = (e) => {
                if (e.target.closest('button, a')) return;
                const id = card.dataset.articleId;
                if (id) this.openArticleDetail(id);
            };
        });
        this._bindCardAuthorClicks(node);   // 可玩性 TOP2：作者头像/名字点进主页
        node.querySelectorAll('.lof-tag-author-mini[data-npc-id]').forEach(el => {
            el.onclick = (e) => {
                e.stopPropagation();   // 小头像直接进主页，不再冒泡到整块的「作者列表」
                this.openAuthorProfile(el.dataset.npcId);
            };
        });
        const myAuthorsEl = document.getElementById('lofTagMyAuthors');
        if (myAuthorsEl) myAuthorsEl.onclick = () => this._openTagAuthors(tagName);
        const colEntry = document.getElementById('lofTagColEntry');
        if (colEntry) colEntry.onclick = () => this._openTagCollections(tagName);
        const tagShare = document.getElementById('lofTagShare');
        if (tagShare) tagShare.onclick = () => this._copyText(this._shareTextForTag(tagName));
        const seedBtn = document.getElementById('lofTagSeedBtn');
        if (seedBtn) seedBtn.onclick = () => this._seedTagByUser(tagName);
        node.querySelector('.lof-tag-search-mock')?.addEventListener('click', () => {
            this.openSearch('', { tagScope: tagName });
        });
    },

    _getTagDetailArticles(tagName, subTab, filter) {
        const ld = AppState.data.lofterData;
        const all = (ld?.articles || []).filter(a => (a.tags || []).includes(tagName));
        if (subTab === 'newest') {
            return all.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).slice(0, 40);
        }
        if (subTab === 'dynamic') {
            // 动态：按关注作者优先 + 时间排
            const followed = new Set(ld.followedAuthorIds || []);
            return all
                .sort((a, b) => {
                    const aFol = followed.has(a.authorNpcId) ? 1 : 0;
                    const bFol = followed.has(b.authorNpcId) ? 1 : 0;
                    if (aFol !== bFol) return bFol - aFol;
                    return (b.createdAt || 0) - (a.createdAt || 0);
                })
                .slice(0, 40);
        }
        if (subTab === 'discover') {
            // 发现：算法混排（小热度 / 多样性）
            return all.sort(() => Math.random() - 0.5).slice(0, 40);
        }
        // 最热（默认）：按热度（hearts + favorites*1.5）+ filter 时间窗
        const now = Date.now();
        let windowMs = Infinity;
        if (filter === 'daily') windowMs = 86400_000;
        else if (filter === 'weekly') windowMs = 7 * 86400_000;
        else if (filter === 'monthly') windowMs = 30 * 86400_000;
        const inWindow = filter === 'all'
            ? all
            : all.filter(a => (now - (a.createdAt || 0)) < windowMs);
        return inWindow
            .sort((a, b) => {
                const hotA = (a.stats?.hearts || 0) + (a.stats?.favorites || 0) * 1.5;
                const hotB = (b.stats?.hearts || 0) + (b.stats?.favorites || 0) * 1.5;
                return hotB - hotA;
            })
            .slice(0, 40);
    },

    // v2.170.0 其他 IP 合集相关 tag（合集名 / 合集 CP / 绑定世界书名）不由主世界 NPC 懒加载补文——
    // 那个世界只有一次性作者在写、中文圈太太们不掺和（世界观也对不上）。
    _isOtherIPTag(tagName) {
        const otherCols = (AppState.data.lofterData?.collections || []).filter(c => c.worldMode === 'other');
        if (!otherCols.length) return false;
        const names = new Set();
        otherCols.forEach(c => {
            if (c.name) names.add(c.name);
            const ccp = c.cp || {};
            if (ccp.mode === 'pair' && ccp.male && ccp.female) names.add(`${ccp.male}×${ccp.female}`);
            (AppState.data.worldBooks || [])
                .filter(wb => (c.worldBookIds || []).includes(wb.id))
                .forEach(wb => names.add(wb.name));
        });
        return names.has(tagName);
    },

    // ===== D3：标签补文（只由用户点「让太太们写几篇」触发；进页面不再自动调模型）=====
    _tagSeedLockKey(tagName) {
        return 'lofter-tag-seed:' + tagName;
    },

    _rerenderTagDetailIfShowing(tagName) {
        const tagNode = document.getElementById('lofTagDetailSubScreen');
        if (tagNode && tagNode.dataset.tagName === tagName) {
            this._rerenderSubScreenInPlace('lofTagDetailSubScreen', () => this._renderTagDetail(tagName));
        }
    },

    // 重画一个已打开的子页面，但留在原来的叠放位置（生成回来时用户可能已经点进了别的页面，不能翻上来盖住它）
    _rerenderSubScreenInPlace(id, render) {
        const old = document.getElementById(id);
        if (!old) return;
        const parent = old.parentNode;
        const next = old.nextSibling;
        render();
        const fresh = document.getElementById(id);
        if (fresh && parent && next && fresh !== next && next.parentNode === parent) {
            parent.insertBefore(fresh, next);
        }
    },

    async _seedTagByUser(tagName) {
        if (!tagName || this._isOtherIPTag(tagName)) return;
        const p = Utils.withLock(this._tagSeedLockKey(tagName),
            () => this._lazySeedTagArticles(tagName, 5),
            () => Utils.showToast(I18n.t('lofter.toast_gen_in_progress', '正在生成中、请稍候')));
        this._rerenderTagDetailIfShowing(tagName);   // withLock 同步段已上锁 → 按钮立刻置灰
        const r = await p;
        if (!r.ran) return;
        if (r.value === 0) Utils.showToast(I18n.t('lofter.toast_tag_seed_empty', '这次没写出新内容，稍后再试'), 2500);
        this._rerenderTagDetailIfShowing(tagName);
    },

    // 给标签补 count 篇（复用短文批量提示词）。返回补进的篇数；没有可用写手返回 null（已提示）。
    async _lazySeedTagArticles(tagName, count = 5) {
        if (this._isOtherIPTag(tagName)) return 0;   // v2.170.0 其他 IP tag 只有该合集的章节、不补主世界 NPC 文
        try {
            const npcs = this._pickLofterNpcs(count);
            if (npcs.length === 0) {
                Utils.showToast(I18n.t('lofter.compose_npc_pool_empty', '中文圈 NPC 池为空、请先在微博 / 放送局填充 CP 设定再来'), 3000);
                return null;
            }

            // v2.305.0 复用短文批量提示词（同一份口径），只多一段 tag 要求 + 这个 tag 下已有的文
            const ld = AppState.data.lofterData;
            const tagTitles = (ld.articles || [])
                .filter(a => (a.tags || []).includes(tagName))
                .slice(0, 8)
                .map(a => a.title || String(a.content || '').replace(/\s+/g, ' ').slice(0, 30));
            const { system, user } = this._buildShortPrompt(npcs, null, null, { tagName, tagTitles });
            const raw = await this._callLLM(user, system);
            const parsed = this._parseLofterBatch(raw, npcs);
            if (parsed.length === 0) return 0;

            const articles = parsed.map(b => {
                const article = this._buildArticleFromBlock(b);
                // 兜底 inject tag（防 LLM 漏 tag）
                if (!article.tags.includes(tagName)) article.tags.unshift(tagName);
                return article;
            });
            const ldNow = AppState.data.lofterData;
            articles.forEach(a => ldNow.articles.unshift(a));
            articles.forEach(a => {
                const npc = (AppState.data.weiboData?.fanFriends || []).find(f => f.id === a.authorNpcId);
                if (npc?.lofter) npc.lofter.articleCount = (npc.lofter.articleCount || 0) + 1;
            });
            Utils.saveData();
            if (typeof CnImage !== 'undefined') CnImage.generate('lofter', articles);
            return articles.length;
        } catch (e) {
            console.warn('[Lofter tag seed]', e);
            return 0;
        }
    },

    // L14 合集粮单：这个标签下的合集（有章节带这个标签的合集），点进合集页
    _collectionsInTag(tagName) {
        const ld = AppState.data.lofterData || {};
        const colIds = new Set((ld.articles || [])
            .filter(a => a.collectionId && (a.tags || []).includes(tagName))
            .map(a => a.collectionId));
        return (ld.collections || [])
            .filter(c => c && colIds.has(c.id))
            .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    },

    _openTagCollections(tagName) {
        const cols = this._collectionsInTag(tagName);
        const listHtml = cols.length
            ? `<div class="lof-sub-list">${cols.map(c => this._renderSubscribedColRow(c)).join('')}</div>`
            : `<div class="lof-sub-empty">${I18n.t('lofter.tag_cols_empty', '这个标签下还没有合集')}</div>`;
        const node = this._openSubScreen('lofTagColsSubScreen', `
            <div class="lof-sub-bar">
                <button class="lof-sub-back" id="lofTagColsBack">‹</button>
                <div class="lof-sub-title">${I18n.t('lofter.tag_collection_food_list', '合集粮单')}</div>
                <span></span>
            </div>
            <div class="lof-sub-scroll">${listHtml}</div>
        `);
        if (!node) return;
        document.getElementById('lofTagColsBack').onclick = () => this._closeSubScreen('lofTagColsSubScreen');
        node.querySelectorAll('.lof-sub-col-row').forEach(row => {
            row.onclick = () => { if (row.dataset.colId) this.openCollectionPage(row.dataset.colId); };
        });
    },

    // L13 我圈太太：这个标签下发过文的作者（按本标签文章数、再按热度排），点进作者主页。
    // 只列名册里还在的作者（一次性笔名 / 已注销没有主页）。
    _authorsInTag(tagName) {
        const ld = AppState.data.lofterData || {};
        const fans = AppState.data.weiboData?.fanFriends || [];
        const byId = new Map();
        (ld.articles || []).forEach(a => {
            if (!a.authorNpcId || !(a.tags || []).includes(tagName)) return;
            const npc = fans.find(f => f.id === a.authorNpcId);
            if (!npc) return;
            const row = byId.get(npc.id) || { npc, count: 0, heat: 0 };
            row.count++;
            row.heat += (a.stats?.hearts || 0);
            byId.set(npc.id, row);
        });
        return [...byId.values()].sort((x, y) => (y.count - x.count) || (y.heat - x.heat));
    },

    _openTagAuthors(tagName) {
        const rows = this._authorsInTag(tagName);
        const followed = new Set(AppState.data.lofterData?.followedAuthorIds || []);
        const listHtml = rows.length
            ? `<div class="lof-sub-list">${rows.map(r => `
                <div class="lof-sub-col-row lof-tag-author-row" data-npc-id="${this._escapeHtml(r.npc.id)}">
                    <div class="lof-sub-col-cover lof-round-cover" style="background:${r.npc.avatarColor || this._colorFromString(r.npc.name || '')}">${this._escapeHtml((r.npc.name || '?')[0])}</div>
                    <div class="lof-sub-col-meta">
                        <div class="lof-sub-col-name">${this._escapeHtml(r.npc.name || '?')}</div>
                        <div class="lof-sub-col-stats">${I18n.t('lofter.tag_author_stats', { n: r.count, heat: r.heat })}${followed.has(r.npc.id) ? ' · ' + I18n.t('lofter.btn_followed', '已关注') : ''}</div>
                    </div>
                    <div class="lof-sub-tag-arrow">›</div>
                </div>`).join('')}</div>`
            : `<div class="lof-sub-empty">${I18n.t('lofter.tag_authors_empty', '这个标签下还没有太太发文')}</div>`;
        const node = this._openSubScreen('lofTagAuthorsSubScreen', `
            <div class="lof-sub-bar">
                <button class="lof-sub-back" id="lofTagAuthorsBack">‹</button>
                <div class="lof-sub-title">${I18n.t('lofter.tag_my_authors', '我圈太太')}</div>
                <span></span>
            </div>
            <div class="lof-sub-scroll">${listHtml}</div>
        `);
        if (!node) return;
        document.getElementById('lofTagAuthorsBack').onclick = () => this._closeSubScreen('lofTagAuthorsSubScreen');
        node.querySelectorAll('.lof-tag-author-row[data-npc-id]').forEach(row => {
            row.onclick = () => this.openAuthorProfile(row.dataset.npcId);
        });
    },

    _formatNumber(n) {
        if (n >= 10000) return (Math.round(n / 1000) / 10) + '万';
        if (n >= 1000) return (Math.round(n / 100) / 10) + 'k';
        return String(n);
    },

    // ========== Phase 3c: 合集页 ==========

    openCollectionPage(collectionId) {
        const ld = AppState.data.lofterData;
        if (!ld) return;
        const collection = (ld.collections || []).find(c => c.id === collectionId);
        if (!collection) {
            Utils.showToast(I18n.t('lofter.toast_collection_not_found', '合集不存在'));
            return;
        }
        this._collectionSort = this._collectionSort || 'asc';     // 'asc' | 'desc'
        this._collectionView = this._collectionView || 'list';    // 'list' | 'grid'
        // D3：合集没章节时不再自动生成第 1 章，空状态里给按钮、用户点了才生成（_generateFirstChapterByUser）
        this._renderCollectionPage(collection);
    },

    // D3：用户在空合集页点「生成第 1 章」（沿用原来自动首章的生成路径和 _chapterLock）
    async _generateFirstChapterByUser(collectionId) {
        const ld = AppState.data.lofterData;
        const collection = (ld?.collections || []).find(c => c.id === collectionId);
        if (!collection) return null;
        if ((ld.articles || []).some(a => a.collectionId === collection.id)) return null;   // 已经有章节了
        if (this._chapterLock) {
            Utils.showToast(I18n.t('lofter.toast_chapter_in_progress', '章节生成中、请稍候'));
            return null;
        }
        const npc = this._getCollectionAuthor(collection);   // v2.170.0
        if (!npc) {
            Utils.showToast(I18n.t('lofter.next_ch_author_gone', '作者已注销、无法续写这个合集（旧章节仍保留）'), 3000);
            return null;
        }
        this._chapterLock = collection.id;
        const rerender = () => {
            const colNode = document.getElementById('lofCollectionSubScreen');
            if (colNode && colNode.dataset.colId === collection.id) {
                this._rerenderSubScreenInPlace('lofCollectionSubScreen', () => this._renderCollectionPage(collection));
            }
        };
        rerender();   // 按钮立刻置灰
        Utils.showToast(I18n.t('lofter.toast_generating_chapter', '正在生成首章、请稍等...'), 6000);
        let ch = null;
        try {
            ch = await this._generateLofterChapterImpl(npc, collection, 1);
            if (ch) {
                collection.chapterCount = 1;
                collection.updatedAt = Date.now();
                AppState.data.lofterData.articles.unshift(ch);
                if (npc.lofter) npc.lofter.articleCount = (npc.lofter.articleCount || 0) + 1;
                Utils.saveData();
            }
        } catch (e) {
            console.warn('[Lofter first chapter]', e);
        } finally {
            this._chapterLock = null;
        }
        if (!ch) Utils.showToast(I18n.t('lofter.toast_first_chapter_failed', '首章没有生成出来，稍后再试'), 2500);
        rerender();
        return ch;
    },

    _renderCollectionPage(collection) {
        const ld = AppState.data.lofterData;
        const author = this._getCollectionAuthor(collection);   // v2.170.0 oneoff 返回虚拟作者（id=null）
        const authorName = author?.name || I18n.t('lofter.deleted_author', '已注销作者');
        const isFollowed = !!(author && author.id && (ld.followedAuthorIds || []).includes(author.id));
        const isSubscribed = (ld.subscribedCollectionIds || []).includes(collection.id);

        const articles = (ld.articles || [])
            .filter(a => a.collectionId === collection.id)
            .sort((a, b) => {
                const cna = a.chapterNum || 0;
                const cnb = b.chapterNum || 0;
                return this._collectionSort === 'asc' ? cna - cnb : cnb - cna;
            });
        const total = articles.length;

        // 「当前在看」= myFootprintArticleIds 里最近一条属于此合集的 article
        const footprint = ld.myFootprintArticleIds || [];
        const currentReadingId = footprint.find(id => articles.some(a => a.id === id));

        const sortIcon = this._collectionSort === 'asc'
            ? '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><polyline points="19 12 12 19 5 12"/></svg>'
            : '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/></svg>';

        const inner = `
            <div class="lof-sub-bar">
                <button class="lof-sub-back" id="lofColBack">‹</button>
                <div class="lof-sub-author-head"${(author && author.id) ? ` data-npc-id="${author.id}"` : ''}>
                    <div class="lof-sub-author-avatar" style="background:${author?.avatarColor || this._colorFromString(authorName)}">${this._escapeHtml((authorName + '')[0])}</div>
                    <span class="lof-sub-author-name">${this._escapeHtml(authorName)}</span>
                </div>
                ${(author && author.id) ? `<button class="lof-detail-follow-btn ${isFollowed ? 'followed' : ''}" id="lofColFollow">${isFollowed ? I18n.t('lofter.btn_followed', '已关注') : I18n.t('lofter.btn_follow', '关注')}</button>` : ''}
                <button class="lof-detail-share-btn" id="lofColShare" aria-label="share">
                    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><polyline points="16 6 12 2 8 6"/><line x1="12" y1="2" x2="12" y2="15"/></svg>
                </button>
                <button class="lof-detail-share-btn" id="lofColMore" aria-label="more">
                    <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>
                </button>
            </div>
            <div class="lof-col-head">
                <div class="lof-col-cover-big" style="background:${collection.coverColor || '#1abc9c'}">
                    <span class="lof-col-cover-text">${this._escapeHtml((collection.name || '?')[0])}</span>
                </div>
                <div class="lof-col-info">
                    <div class="lof-col-name-big">${this._escapeHtml(collection.name)} <span class="lof-col-total">(${total})</span>${collection.status === 'finished' ? `<span class="lof-col-finished-badge">${I18n.t('lofter.col_finished', '完结')}</span>` : ''}</div>
                    <div class="lof-col-desc">${this._escapeHtml(collection.description || '')}</div>
                    <button class="lof-col-sub-btn-big ${isSubscribed ? 'subscribed' : ''}" id="lofColSubBtn">${isSubscribed ? I18n.t('lofter.btn_subscribed', '已订阅') : I18n.t('lofter.btn_subscribe_collection', '订阅合集')}</button>
                </div>
            </div>
            <div class="lof-col-toolbar">
                <button class="lof-col-sort-btn" id="lofColSortBtn">
                    ${sortIcon}
                    <span>${this._collectionSort === 'asc' ? I18n.t('lofter.sort_asc', '正序') : I18n.t('lofter.sort_desc', '倒序')}</span>
                </button>
                <div class="lof-col-toolbar-right">
                    <button class="lof-col-write-btn" id="lofColWriteBtn">
                        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>
                        <span>${collection.status === 'finished' ? I18n.t('lofter.btn_write_epilogue', '续写番外') : I18n.t('lofter.btn_write_next_chapter', '续写下一章')}</span>
                    </button>
                    <button class="lof-view-toggle" id="lofColViewToggle" aria-label="toggle view">
                        ${this._viewToggleIcon(this._collectionView)}
                    </button>
                </div>
            </div>
            <div class="lof-col-body">
                ${articles.length === 0
                    ? `<div class="lof-empty"><div class="lof-empty-text">${I18n.t('lofter.col_empty', '合集还没有任何章节')}</div>${author
                        ? `<button class="lof-refresh-btn" id="lofColFirstChBtn" ${this._chapterLock ? 'disabled' : ''}>${this._chapterLock === collection.id
                            ? I18n.t('lofter.col_first_ch_busy', '正在写第 1 章…')
                            : I18n.t('lofter.col_first_ch_btn', '生成第 1 章')}</button>`
                        : ''}</div>`
                    : articles.map(a => this._renderCollectionChapterRow(a, currentReadingId, this._collectionView)).join('')
                }
                <div class="lof-col-end">${I18n.t('lofter.col_end', '没有更多内容了哦')}</div>
            </div>
        `;

        const node = this._openSubScreen('lofCollectionSubScreen', inner);
        if (!node) return;
        node.dataset.colId = collection.id;   // 首章生成回来时只刷新还停在这本合集的页面
        const firstChBtn = document.getElementById('lofColFirstChBtn');
        if (firstChBtn) firstChBtn.onclick = () => this._generateFirstChapterByUser(collection.id);
        document.getElementById('lofColBack').onclick = () => this._closeSubScreen('lofCollectionSubScreen');
        // v2.73.10: 4 处去掉多余的 _closeSubScreen —— _renderCollectionPage 内部已 _openSubScreen（见 existed 自己 remove + append）、之前先 close 再 render 是无害但多余的双关闭
        const followBtn = document.getElementById('lofColFollow');
        if (followBtn && author && author.id) {
            followBtn.onclick = () => {
                this._toggleFollowAuthor(author.id);
                this._renderCollectionPage(collection);
            };
        }
        // 可玩性 TOP2：作者区点进主页（oneoff 合集 author.id 为 null，模板没给 data-npc-id、querySelector 天然找不到）
        const colAuthorHeadEl = node.querySelector('.lof-sub-author-head[data-npc-id]');
        if (colAuthorHeadEl) {
            colAuthorHeadEl.onclick = () => this.openAuthorProfile(colAuthorHeadEl.dataset.npcId);
        }
        document.getElementById('lofColSubBtn').onclick = () => {
            this._toggleSubscribeCollection(collection.id);
            this._renderCollectionPage(collection);
        };
        document.getElementById('lofColSortBtn').onclick = () => {
            this._collectionSort = this._collectionSort === 'asc' ? 'desc' : 'asc';
            this._renderCollectionPage(collection);
        };
        document.getElementById('lofColViewToggle').onclick = () => {
            this._collectionView = this._collectionView === 'list' ? 'grid' : 'list';
            this._renderCollectionPage(collection);
        };
        document.getElementById('lofColWriteBtn').onclick = () => this.showNextChapterModal(collection.id);
        const colShare = document.getElementById('lofColShare');
        if (colShare) colShare.onclick = () => this._copyText(this._shareTextForCollection(collection));
        // v2.171.0 不感兴趣：删除整个合集及全部章节
        const colMore = document.getElementById('lofColMore');
        if (colMore) colMore.onclick = () => {
            if (!confirm(I18n.t('lofter.del_collection_confirm', { name: collection.name || '?' }))) return;
            this._deleteCollection(collection.id);
            this._closeSubScreen('lofCollectionSubScreen');
            this._closeSubScreen('lofTagDetailSubScreen');
            Utils.showToast(I18n.t('lofter.del_done', '已删除、不再展示'), 2500);
            this.render();
        };
        node.querySelectorAll('.lof-col-chapter-row').forEach(row => {
            row.onclick = () => {
                const id = row.dataset.articleId;
                if (id) this.openArticleDetail(id);
            };
        });
    },

    // ========== Phase 3d: 长篇章节生成（仿 pixiv 模式、纯中文重写、不动 pixiv 字面量）==========

    // 创建一个新合集 + 生成第 1 章
    // userPrompt：用户在 compose modal 填的「主题方向」—— v2.305.0 起存在合集上（premise）、每章都带（paro / AU 不再第 2 章就丢）
    // worldOpts（v2.170.0）：null = 主世界现状；{ worldMode:'main', worldBookIds:[...] } = 主世界+加选（综漫）；
    //   { worldMode:'other', worldBookIds:[...], cp:{male,female,mode} } = 其他 IP、一次性作者执笔（npc 参数传 null）
    async _generateLofterCollection(npc, ip = null, userPrompt = null, styleChoice = 'random', worldOpts = null) {
        if (this._chapterLock) {
            Utils.showToast(I18n.t('lofter.toast_chapter_in_progress', '章节生成中、请稍候'));
            return null;
        }
        const isOther = worldOpts?.worldMode === 'other';
        if (isOther) {
            if (!Array.isArray(worldOpts.worldBookIds) || worldOpts.worldBookIds.length === 0) return null;
            npc = {
                id: null,
                name: this._randomPenName(),
                handle: null,
                bio: '',
                contentTags: [],
                writingStyle: '',
                followerCount: 600 + Math.floor(Math.random() * 2400),
                lofter: null,
                _isOneoff: true
            };
        } else if (!npc || !npc.lofter?.enabled || npc.type !== 'fan_writer') {
            console.warn('[Lofter collection] invalid npc:', npc?.name);
            return null;
        }
        const ld = AppState.data.lofterData;
        if (!ld) return null;

        this._chapterLock = npc.id || 'oneoff_col';
        try {
            // v2.81.0 文风：解析用户选的文风（或随机）、整本合集统一、续章继承
            // v2.144.0 用户没显式选合集文风（random）且作者设了个人文风 → 不盖合集文风、
            // 让整本合集走作者个人文风（章节 prompt 分层：无合集文风时才注入 npc.writingStyle）。
            // 作者没个人文风时维持原状（random 仍随机选一款、保证合集有文风）。一次性作者无个人文风、恒走随机。
            const selectedStyle = (styleChoice === 'random' && npc.writingStyle)
                ? null
                : this._resolveWritingStyle(styleChoice);
            const styleInstruction = this._styleInstructionFor(selectedStyle);

            // 1. 创建 collection 元数据（先 LLM 生成 名 + 描述、再生成第 1 章）
            const collectionMeta = await this._generateCollectionMeta(npc, ip, userPrompt, styleInstruction, worldOpts);
            if (!collectionMeta) return null;

            const collection = {
                id: 'col_' + this._uuid(),
                name: collectionMeta.name,
                description: collectionMeta.description,
                authorNpcId: npc.id || null,
                authorType: isOther ? 'oneoff' : 'npc',      // v2.170.0
                authorName: npc.name,                        // v2.170.0 oneoff 显示用；npc 合集也存一份兜底
                worldMode: isOther ? 'other' : 'main',       // v2.170.0（老合集 undefined 也按 main 解释）
                worldBookIds: (worldOpts && Array.isArray(worldOpts.worldBookIds)) ? worldOpts.worldBookIds.slice() : [],
                cp: isOther ? (worldOpts.cp || { male: '', female: '', mode: 'none' }) : null,   // v2.170.0 仅 other 用
                coverPattern: 'solid', // v2.73.11: CSS 渲染只用 coverColor 纯色（无渐变铁律）
                coverColor: this._randomCollectionCoverColor(),
                emojiTag: collectionMeta.emojiTag || null,
                emojiTagCount: collectionMeta.emojiTagCount || 0,
                chapterCount: 0,
                subscribers: Math.floor(Math.random() * Math.max(20, (npc.followerCount || 1000) * 0.05)),
                hearts: 0,
                isUserSubscribed: false,
                writingStyleId: selectedStyle ? selectedStyle.id : null,  // v2.81.0 本合集文风、续章读它保持一致
                premise: userPrompt ? String(userPrompt).trim() : '',     // v2.305.0 开合集时作者定的主题方向、每章常驻
                createdAt: Date.now(),
                updatedAt: Date.now()
            };
            ld.collections.push(collection);
            if (npc.lofter) {
                npc.lofter.collectionIds = npc.lofter.collectionIds || [];
                npc.lofter.collectionIds.push(collection.id);
            }
            Utils.saveData();

            // 2. 生成第 1 章（主题方向已存在 collection.premise、章节提示词自己读；styleInstruction 透传统一文风）
            const ch1 = await this._generateLofterChapterImpl(npc, collection, 1, ip, null, styleInstruction);
            if (!ch1) {
                // v2.305.0 第 1 章失败：不留 0 章空合集（会被提示「开好了」、还会一直占着自动开合集的名额）
                ld.collections = (ld.collections || []).filter(c => c.id !== collection.id);
                if (npc.lofter && Array.isArray(npc.lofter.collectionIds)) {
                    npc.lofter.collectionIds = npc.lofter.collectionIds.filter(id => id !== collection.id);
                }
                Utils.saveData();
                return null;
            }
            collection.chapterCount = 1;
            collection.updatedAt = Date.now();
            ld.articles.unshift(ch1);
            if (npc.lofter) npc.lofter.articleCount = (npc.lofter.articleCount || 0) + 1;
            Utils.saveData();
            return collection;
        } finally {
            this._chapterLock = null;
        }
    },

    // 续章（chapterCount + 1）+ 可选 userHint（仿 pixiv 同款）
    async _generateNextLofterChapter(collectionId, userHint = null, opts = null) {
        if (this._chapterLock) return null;
        const ld = AppState.data.lofterData;
        const collection = (ld?.collections || []).find(c => c.id === collectionId);
        if (!collection) return null;
        const npc = this._getCollectionAuthor(collection);   // v2.170.0 oneoff 合集派生虚拟作者、可正常续章
        if (!npc) return null;

        this._chapterLock = collectionId;
        try {
            const nextNum = (collection.chapterCount || 0) + 1;
            const isEnding = !!(opts && opts.isEnding);
            const chapter = await this._generateLofterChapterImpl(npc, collection, nextNum, null, userHint, null, isEnding);
            if (chapter && isEnding) collection.status = 'finished';   // v2.171.0 结局章：合集完结
            if (chapter) {
                collection.chapterCount = nextNum;
                collection.updatedAt = Date.now();
                ld.articles.unshift(chapter);
                if (npc.lofter) npc.lofter.articleCount = (npc.lofter.articleCount || 0) + 1;
                Utils.saveData();
            }
            return chapter;
        } finally {
            this._chapterLock = null;
        }
    },

    // 实际单章生成 (仿 pixiv generateNovel 流程、纯中文 prompt 重写)
    // userHint: 用户给本章方向（仅本章适用、不延续到后续章节、pixiv 同款）
    // styleInstruction: v2.81.0 本合集统一文风指令块；不传（null）则从 collection.writingStyleId 推导（续章 / 自动首章路径走这条）
    async _generateLofterChapterImpl(npc, collection, chapterNum, ip = null, userHint = null, styleInstruction = null, isEnding = false) {
        const ld = AppState.data.lofterData;
        const isOther = collection?.worldMode === 'other';   // v2.170.0
        const worldCtx = this._getCollectionWorldContext(collection);
        const plotGate = isOther ? { promptGateText: '' } : this._getPlotGate();
        const cp = AppState.data.broadcast?.cpSettings || {};
        if (styleInstruction === null) styleInstruction = this._styleInstructionFor(this._resolveCollectionStyle(collection));

        // 前序章节滑动窗口（FULL_TEXT_WINDOW = 3）
        const FULL_TEXT_WINDOW = this.FULL_TEXT_WINDOW;   // v2.171.0 3→5
        const prevChapters = (ld.articles || [])
            .filter(a => a.collectionId === collection.id)
            .sort((a, b) => (a.chapterNum || 0) - (b.chapterNum || 0));
        const fromIdx = Math.max(0, prevChapters.length - FULL_TEXT_WINDOW);
        const prevContext = prevChapters.map((ch, i) => {
            if (i >= fromIdx) {
                return `【第 ${ch.chapterNum || (i + 1)} 章「${ch.title || ''}」— 全文】\n${ch.content || ''}`;
            }
            // v2.171.0 记忆优先用隐藏 synopsis（约300字、专供衔接）、老章节回退 summary
            const synopsis = ch.synopsis || ch.summary || (ch.content || '').replace(/\s+/g, ' ').slice(0, 200) + '…';
            return `【第 ${ch.chapterNum || (i + 1)} 章「${ch.title || ''}」— 摘要】\n${synopsis}`;
        }).join('\n\n');

        // v2.178.0 P3 3-5: collection.status 在这里读到的是「本章生成前」的状态——
        // _generateNextLofterChapter 只在 isEnding 且成功后才把它设成 finished，
        // 所以 alreadyFinished 只在「合集本来就已完结、这次是完结后加更」时为真。
        const alreadyFinished = collection.status === 'finished';
        const positionNote = isEnding
            ? `你在写本合集的**最终章（结局）**。前序章节见上方。收束主要的伏笔、矛盾与情感线，给出完整、有余韵的结局；不要再留待续的悬念、不要写成又一个普通过渡章；是否圆满由剧情自然决定、不强行 HE/BE。`
            : (chapterNum === 1
                ? '你在写第 1 章 — 这是**长篇连载的开篇**、不是一篇 oneshot。你的任务是：建立基调、引入角色、抛出一个能撑起后续章节的核心张力，让读者读完想追下一章。**不要在第 1 章里把故事讲完** — 一切情节都是"刚开始"。'
                : alreadyFinished
                    ? `本合集正篇已完结、结局章已经写过。本章是**完结后的番外／后日谈**——不要重新推进主线冲突、不要引入新的核心矛盾；写完结后角色的日常生活、感情落定后的温情片段、或某个小事件的后日谈即可，调性可以比正篇更轻松。`
                    : `你在写第 ${chapterNum} 章。前序章节见上方（最近 ${FULL_TEXT_WINDOW} 章给全文、更早章节给摘要）。第 ${chapterNum - 1} 章是故事当前到达的位置。新一章从那个状态后**自然推进** — 不要重述前一章结尾、不要复述已发生的对话。`);

        // userHint block：逐章方向只管本章（pixiv 同款）；整本的主题方向在【合集】里（collection.premise）
        const userHintBlock = userHint
            ? `\n【作者给本章的方向（最高优先级、只管本章）】\n${userHint}\n↑ 请按此方向写本章。\n`
            : (chapterNum === 1 ? '' : `\n【本章方向】\n用户没给本章具体方向。接着上一章的处境往下写。\n`);

        const cpInfo = (!isOther && cp.cpCharA && cp.cpCharB)
            ? `\n【CP】主要 CP: ${cp.cpCharA} × ${cp.cpCharB}${cp.cpNickname ? `（${cp.cpNickname}）` : ''}\n`
            : '';

        const ipNote = ip ? `\n【IP / Tag 倾向】围绕 #${ip}# 这个圈层 / 作品展开。\n` : '';

        const lenSpec = this._chapterLengthSpec();
        const prompt = `你是中文 lofter 平台资深同人作者、正在写一篇**长篇连载小说**的章节（不是单篇 oneshot）。基于以下世界观和合集背景写本章（${lenSpec.label}）。

【连载创作铁律 — 不可妥协】
1. **连贯推进**：第 1 章建立可以撑起后续章节的张力；续章从前一章结束的状态自然推进、不重述、不复述对话。
2. **节奏自然**：按角色和情境的真实速度发展、不快进、不跳过情感铺垫、不在本章解决新抛出的事件。
3. **不重复**：前序章节里已发生的事件、对话、情感拐点都不要再写一遍。
4. **角色忠实**：严格按世界观和角色既定性格、OOC 绝对禁止。
5. **原作尊重**：不违背已设定的剧情时间线和世界观铁律。

${this._NARRATIVE_STANCE}

【世界观】
${worldCtx || '（未设定、围绕 CP 和合集主题写）'}
${cpInfo}
${ipNote}
${plotGate.promptGateText}

【作者身份】
你是同人作家「${npc.name}」${npc.handle ? `（@${npc.handle}）` : ''}。${npc.bio || ''}
你偏好的创作主题：${(npc.contentTags || []).join('、') || '同人创作'}。${(!styleInstruction && npc.writingStyle) ? '\n你的个人文风：' + npc.writingStyle + '（请贯穿全文）。' : ''}

【合集】
- 合集名：${collection.name}
- 合集介绍：${collection.description || ''}${collection.premise ? `\n- 开合集时作者定的主题方向（整本都按这个来）：${collection.premise}` : ''}
- 当前正在写：第 ${chapterNum} 章

${prevContext ? `【故事到目前为止 — 前序章节】\n（最近 ${FULL_TEXT_WINDOW} 章给全文、让你能看到具体的开头和结尾；更早章节给摘要、作为事实记录。）\n${prevContext}` : ''}

【本章定位】
${positionNote}
${userHintBlock}${styleInstruction}
【创作要求】
- 视角：第三人称限制（默认）—— 全角括号（）包裹内心独白
- 长度：${lenSpec.label}、不少于 ${lenSpec.min} 字、一个完整的场景或紧凑的双场景
- 文风：若上方有【文风要求】则严格以其为准；无则自然有节制、对白具体、心理细腻
- 不要"流水账"、不要"快进剧情"
- **章节末态**：${isEnding ? '这是结局章 — 完整收束、余韵收尾、不再吊下一章、不要"欲知后事"式结尾。' : alreadyFinished ? '这是番外 — 在一个温和的落点收住，不必留悬念。' : '本章推进完自然收住，不必每章都卡在悬念上；不要给一个全书完结感的结尾、不要"今天就到这里"式收束。'}

【底线】
- 不评判其他粉丝群体 / 不贬低其他作品 CP
- 不主动提及现实政治 / 性别议题
- OOC 是禁止的、严格按角色既定性格写

【铁律】简体中文输出。严禁繁体字。严禁日语整句（OOC 等少数 ACG 圈缩写可保留）。

【输出格式】严格按以下标签输出、不要 JSON、不要 markdown 代码块：
<TITLE>章节标题</TITLE>
<SUMMARY>1-2 句章节摘要、搜索结果里显示用、80 字内</SUMMARY>
<SYNOPSIS>约300字的本章摘要：场景、按时间顺序的关键事件、情感转折点、人物关系现状、尚未说破的事、未兑现的约定或伏笔、1-2句关键原话。此摘要供后续章节衔接记忆用、读者看不到。</SYNOPSIS>
<CONTENT>
章节正文 ...
</CONTENT>`;

        try {
            const raw = await this._callLLM(prompt);
            const title = (raw.match(/<TITLE>([\s\S]*?)<\/TITLE>/i) || [])[1]?.trim();
            const summary = (raw.match(/<SUMMARY>([\s\S]*?)<\/SUMMARY>/i) || [])[1]?.trim();
            const synopsis = (raw.match(/<SYNOPSIS>([\s\S]*?)<\/SYNOPSIS>/i) || [])[1]?.trim();
            // v2.305.0 长章偶尔漏写 </CONTENT>：没有闭合标签时取到全文末尾（不再整章作废）；剥掉尾部代码围栏
            const content = (raw.match(/<CONTENT>([\s\S]*?)(?:<\/CONTENT>|$)/i) || [])[1]?.replace(/\n?\x60{3}\s*$/, '').trim();
            if (!content || content.length < 300) {
                console.warn('[Lofter chapter] content too short or missing', { title, summaryLen: summary?.length, contentLen: content?.length });
                Utils.showToast(I18n.t('lofter.toast_chapter_gen_failed', '章节生成失败、请稍后重试'));
                return null;
            }
            const fc = npc.followerCount || 1000;
            const now = Date.now();
            const article = {
                id: 'lof_' + this._uuid(),
                type: 'long',
                title: title || `第 ${chapterNum} 章`,
                summary: summary || (content.slice(0, 80) + '...'),
                synopsis: synopsis || null,   // v2.171.0 隐藏记忆摘要（约300字、读者不可见）
                content,
                hasImages: false,
                imageCount: 0,
                // v2.73.9: tags 加合集名 + CP 名 / 主作品名 — 之前只有 npc.contentTags + ip、tag 详情页 / 订阅 tag 找不到长篇章节
                tags: (() => {
                    const baseTags = [];
                    if (collection?.name) baseTags.push(collection.name);
                    if (isOther) {
                        // v2.170.0 其他 IP：tag = 合集名 + 合集 CP + 绑定世界书名（当 IP tag 用）
                        const ccp = collection.cp || {};
                        if (ccp.mode === 'pair' && ccp.male && ccp.female) baseTags.push(`${ccp.male}×${ccp.female}`);
                        (AppState.data.worldBooks || [])
                            .filter(wb => (collection.worldBookIds || []).includes(wb.id))
                            .slice(0, 2)
                            .forEach(wb => baseTags.push(wb.name));
                    } else {
                        if (cp.cpNickname) baseTags.push(cp.cpNickname);
                        else if (cp.cpCharA && cp.cpCharB) baseTags.push(`${cp.cpCharA}×${cp.cpCharB}`);
                        if (cp.productionName) baseTags.push(cp.productionName);
                    }
                    baseTags.push(...(npc.contentTags || []).slice(0, 2));
                    if (ip) baseTags.push(ip);
                    // dedup + 上限 6
                    return [...new Set(baseTags.filter(Boolean))].slice(0, 6);
                })(),
                authorNpcId: npc.id || null,   // v2.170.0 一次性作者无 npc id
                authorName: npc.name,
                collectionId: collection.id,
                chapterNum,
                cpFlag: isOther ? 'none' : ((cp.cpCharA && cp.cpCharB) ? 'main' : 'none'),
                stats: {
                    hearts: Math.floor(Math.random() * fc * 0.06),
                    favorites: Math.floor(Math.random() * fc * 0.02),
                    comments: 0
                },
                commentsList: [],   // 长篇章节默认没自带评论（用户进详情页可触发再生成、Phase 4）
                userHint: userHint || null,    // 仅本章适用、pixiv 同款（便于将来 reroll）
                editedAt: now,
                editedAgoDisplay: '刚刚', // v2.73.8: i18n 黑名单 — 不存 I18n.t 输出（切语言后字段不会跟着变、且会喂回某些上下文）
                // v2.305.0 同一本合集的编辑属地固定（不再每章换一个城市）；老合集第一次续章时补上
                editLocation: collection.authorLocation || (collection.authorLocation = this._randomEditLocation()),
                createdAt: now,
                isInvalid: false
            };
            return article;
        } catch (e) {
            console.error('[Lofter chapter gen]', e);
            Utils.showToast(I18n.t('lofter.toast_chapter_gen_failed', '章节生成失败：') + (e.message || ''));
            return null;
        }
    },

    // 合集元数据生成（名 + 描述、不算章节内容、独立轻量 LLM 调用）
    // userPrompt：用户给的合集主题方向（最高优先级、影响合集名 + 简介 + 情绪标签的取舍）
    async _generateCollectionMeta(npc, ip = null, userPrompt = null, styleInstruction = '', worldOpts = null) {
        const isOther = worldOpts?.worldMode === 'other';   // v2.170.0 其他 IP 合集：世界观/CP/剧情闸门全走合集自带
        const cp = AppState.data.broadcast?.cpSettings || {};
        const worldCtx = this._getCollectionWorldContext({ worldMode: worldOpts?.worldMode, worldBookIds: worldOpts?.worldBookIds || [], cp: worldOpts?.cp });
        const plotGate = isOther ? { promptGateText: '' } : this._getPlotGate(); // 其他 IP 与主世界剧情进度无关；main 路径保留 v2.73.11 的 gate
        const cpStr = isOther ? '' : (cp.cpCharA && cp.cpCharB ? `${cp.cpCharA} × ${cp.cpCharB}` : '');
        const userPromptBlock = userPrompt
            ? `\n【作者给这个合集的方向（最高优先级）】\n${userPrompt}\n↑ 合集名 + 简介 + 情绪标签都应该围绕这个方向。但不要直接把方向当合集名照抄、而是写出一个有记忆点的"作者本人会取的名字"。\n`
            : '';
        // v2.305.0 没选合集文风时、作者有个人文风就用它（之前这条路上作者文风没进来）
        const personalStyle = (!styleInstruction && npc.writingStyle) ? `\n你的个人文风：${npc.writingStyle}\n↑ 合集名 / 简介 / 情绪标签的气质应贴合这个文风。\n` : '';
        const prompt = `你是中文 lofter 平台同人作者「${npc.name}」、即将开一个新的连载合集。

【世界观】
${worldCtx || '（未设定）'}
${cpStr ? `【CP】${cpStr}` : ''}
${ip ? `【tag】#${ip}#` : ''}
${plotGate.promptGateText}
${userPromptBlock}${styleInstruction ? `${styleInstruction}↑ 合集名 / 简介 / 情绪标签的气质应贴合这个文风基调。\n` : personalStyle}
你偏好：${(Array.isArray(npc.contentTags) ? npc.contentTags : []).join('、') || '同人创作'}
合集情绪标签（可选）：很甜 / 很虐 / 很真实 / 很治愈 / 很离谱

书名按这本的题材和文风来取，是作者本人会取的、有记忆点的名字，不要把题材或梗名直接当书名。

【输出格式】
<NAME>合集名（短而有记忆点、4-12 字）</NAME>
<DESC>合集介绍（1-2 句、不超过 40 字、作者本人随手写的口吻）</DESC>
<EMOJI_TAG>合集情绪标签、只能从上方 5 个里选一个、不要其他</EMOJI_TAG>

【铁律】简体中文输出。不要 JSON / markdown。`;

        try {
            const raw = await this._callLLM(prompt);
            const name = (raw.match(/<NAME>([\s\S]*?)<\/NAME>/i) || [])[1]?.trim();
            const description = (raw.match(/<DESC>([\s\S]*?)<\/DESC>/i) || [])[1]?.trim();
            const emojiTag = (raw.match(/<EMOJI_TAG>([\s\S]*?)<\/EMOJI_TAG>/i) || [])[1]?.trim();
            if (!name) return null;
            return {
                name,
                description: description || '',
                emojiTag: ['很甜', '很虐', '很真实', '很治愈', '很离谱'].includes(emojiTag) ? emojiTag : null,
                emojiTagCount: emojiTag ? Math.floor(20 + Math.random() * 100) : 0
            };
        } catch (e) {
            console.warn('[Lofter collection meta gen]', e);
            return null;
        }
    },

    _randomCollectionCoverColor() {
        const palette = ['#1abc9c', '#ff8e7c', '#a78bfa', '#62b6cb', '#f5b800', '#ff6b9d', '#36b8d8', '#9b59b6'];
        return palette[Math.floor(Math.random() * palette.length)];
    },

    _randomEditLocation() {
        const cities = ['北京', '上海', '广东', '江苏', '浙江', '四川', '湖北', '湖南', '陕西', '辽宁', '海外', '台湾'];
        return cities[Math.floor(Math.random() * cities.length)];
    },

    // ===== v2.170.0 一次性作者（月读机制并入）=====
    // 其他 IP 合集由一次性笔名作者执笔：发布时随机生成、不进 weiboData.fanFriends 名册、用完不复用。
    _randomPenName() {
        const a = ['临', '江', '沈', '顾', '苏', '陆', '温', '叶', '南', '云', '墨', '青', '白', '长', '远', '澹', '疏', '寒', '晚', '宋'];
        const b = ['川', '栀', '遇', '歌', '野', '迟', '序', '安', '陵', '澜', '声', '息', '枝', '舟', '酌', '鹤', '宁', '梧', '笙', '砚'];
        const pick = arr => arr[Math.floor(Math.random() * arr.length)];
        return pick(a) + pick(b) + (Math.random() < 0.5 ? pick(b) : '');
    },

    // 合集作者解析：npc 合集查共用名册；oneoff 合集派生虚拟作者对象（不持久化、每次从 collection 派生）
    // 生成管线与展示层统一走这里，别再直接 fanFriends.find(collection.authorNpcId)。
    _getCollectionAuthor(collection) {
        if (!collection) return null;
        if (collection.authorType === 'oneoff') {
            return {
                id: null,
                name: collection.authorName || '佚名',
                handle: null,
                bio: '',
                contentTags: [],
                writingStyle: '',
                followerCount: 800,
                lofter: null,
                _isOneoff: true
            };
        }
        return (AppState.data.weiboData?.fanFriends || []).find(f => f.id === collection.authorNpcId) || null;
    },

    // ===== v2.171.0 不感兴趣（内容删除、仿真 lofter 语义）=====
    // 删的是内容与用户互动引用；NPC 本人不动（删号退圈走文手管理）。
    _deleteArticle(articleId) {
        const ld = AppState.data.lofterData;
        if (!ld) return;
        const article = (ld.articles || []).find(a => a.id === articleId);
        if (typeof CnImage !== 'undefined') CnImage.removeFor(article);
        ld.articles = (ld.articles || []).filter(a => a.id !== articleId);
        ['myLikedArticleIds', 'myFavoritedArticleIds', 'myFootprintArticleIds', 'myReadLaterArticleIds'].forEach(k => {
            if (Array.isArray(ld[k])) ld[k] = ld[k].filter(id => id !== articleId);
        });
        // v2.178.0 P2 2-5: 回退作者 articleCount，避免虚高把零产出 NPC 拉进「够格文手」池
        if (article?.authorNpcId) {
            const npc = (AppState.data.weiboData?.fanFriends || []).find(f => f.id === article.authorNpcId);
            if (npc?.lofter) npc.lofter.articleCount = Math.max(0, (npc.lofter.articleCount || 0) - 1);
        }
        Utils.saveData();
    },

    _deleteCollection(collectionId) {
        const ld = AppState.data.lofterData;
        if (!ld) return;
        const collection = (ld.collections || []).find(c => c.id === collectionId);
        const chapterIds = new Set((ld.articles || []).filter(a => a.collectionId === collectionId).map(a => a.id));
        ld.articles = (ld.articles || []).filter(a => a.collectionId !== collectionId);
        ld.collections = (ld.collections || []).filter(c => c.id !== collectionId);
        if (Array.isArray(ld.subscribedCollectionIds)) ld.subscribedCollectionIds = ld.subscribedCollectionIds.filter(id => id !== collectionId);
        ['myLikedArticleIds', 'myFavoritedArticleIds', 'myFootprintArticleIds', 'myReadLaterArticleIds'].forEach(k => {
            if (Array.isArray(ld[k])) ld[k] = ld[k].filter(id => !chapterIds.has(id));
        });
        // v2.178.0 P2 2-5: 按实际删除的章节数回退作者 articleCount；oneoff 合集无真实 NPC，跳过
        if (collection?.authorNpcId && chapterIds.size > 0) {
            const npc = (AppState.data.weiboData?.fanFriends || []).find(f => f.id === collection.authorNpcId);
            if (npc?.lofter) npc.lofter.articleCount = Math.max(0, (npc.lofter.articleCount || 0) - chapterIds.size);
        }
        (AppState.data.weiboData?.fanFriends || []).forEach(npc => {
            if (npc.lofter?.collectionIds) npc.lofter.collectionIds = npc.lofter.collectionIds.filter(id => id !== collectionId);
        });
        Utils.saveData();
    },

    // ========== Phase 4b: 设置 sub-screen ==========

    openSettingsSubScreen() {
        const ld = AppState.data.lofterData;
        if (!ld) return;
        const s = ld.settings;

        const inner = `
            <div class="lof-sub-bar">
                <button class="lof-sub-back" id="lofSettingsBack">‹</button>
                <div class="lof-sub-title">${I18n.t('lofter.settings_title', '设置')}</div>
                <span></span>
            </div>
            <div class="lof-settings-body">
                <div class="lof-settings-section">
                    <div class="lof-settings-section-title">${I18n.t('lofter.settings_section_autogen', '自动生成')}</div>
                    <label class="lof-settings-row">
                        <span class="lof-settings-row-label">${I18n.t('lofter.settings_auto_gen_enabled', '剧情更新时自动生成内容')}</span>
                        <input type="checkbox" id="lofSettingsAutoGen" ${s.autoGenOnNewPlot ? 'checked' : ''}>
                    </label>
                    <div class="lof-settings-hint">${I18n.t('lofter.settings_auto_gen_hint', '与 Pixiv 同款机制：放送局新增剧情节点时、自动后台生成对应数量的 lofter 短文 / 长篇内容')}</div>
                    <label class="lof-settings-row">
                        <span class="lof-settings-row-label">${I18n.t('lofter.settings_auto_gen_count', '每次触发生成数量')}</span>
                        <input type="number" id="lofSettingsAutoGenCount" min="1" max="5" value="${s.autoGenCount || 2}" class="lof-settings-number">
                    </label>
                </div>
                <div class="lof-settings-section">
                    <div class="lof-settings-section-title">${I18n.t('lofter.settings_section_display', '显示')}</div>
                    <label class="lof-settings-row">
                        <span class="lof-settings-row-label">${I18n.t('lofter.settings_default_view', '默认视图')}</span>
                        <select id="lofSettingsDefaultView" class="lof-settings-select">
                            <option value="grid" ${s.defaultViewMode === 'grid' ? 'selected' : ''}>${I18n.t('lofter.view_grid', '网格')}</option>
                            <option value="list" ${s.defaultViewMode === 'list' ? 'selected' : ''}>${I18n.t('lofter.view_list', '列表')}</option>
                        </select>
                    </label>
                </div>
                <div class="lof-settings-section">
                    <div class="lof-settings-section-title">${I18n.t('lofter.settings_section_longform', '长篇连载')}</div>
                    <label class="lof-settings-row">
                        <span class="lof-settings-row-label">${I18n.t('lofter.settings_chapter_length', '每章篇幅')}</span>
                        <select id="lofSettingsChapterLen" class="lof-settings-select">
                            <option value="short" ${s.chapterLength === 'short' ? 'selected' : ''}>${I18n.t('lofter.chapter_len_short', '短（800–1200 字）')}</option>
                            <option value="medium" ${(!s.chapterLength || s.chapterLength === 'medium') ? 'selected' : ''}>${I18n.t('lofter.chapter_len_medium', '中（1500–2500 字）')}</option>
                            <option value="long" ${s.chapterLength === 'long' ? 'selected' : ''}>${I18n.t('lofter.chapter_len_long', '长（2800–4000 字）')}</option>
                        </select>
                    </label>
                    <button class="lof-settings-entry-btn" id="lofStyleMgrBtn">
                        <span>${I18n.t('lofter.settings_style_mgr', '文风库（启用停用 · 新建自定义）')}</span>
                        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>
                    </button>
                    <div class="lof-settings-hint">${I18n.t('lofter.settings_style_mgr_hint', '开新合集时可选的文风款式。停用的不再出现在下拉里；也可以新建自己的文风。')}</div>
                </div>
                <div class="lof-settings-section">
                    <div class="lof-settings-section-title">${I18n.t('lofter.settings_section_writers', '文手 · NPC 管理')}</div>
                    <button class="lof-settings-entry-btn" id="lofWriterMgrBtn">
                        <span>${I18n.t('lofter.settings_writer_mgr', '管理文手 / NPC（偏好 · 文风 · 启用停用 · 删除）')}</span>
                        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>
                    </button>
                    <div class="lof-settings-hint">${I18n.t('lofter.settings_writer_mgr_hint', '改偏好 / 文风、停用不想看的（自动刷新与随机点名都不再选到 ta）、或删号退圈。这里管的是全部中文圈 NPC（文手 / 画手 / CP 粉 / 情报站）、与微博共用、改动两边同步。')}</div>
                </div>
                <div class="lof-settings-section">
                    <button class="lof-settings-save-btn" id="lofSettingsSave">${I18n.t('lofter.settings_save', '保存设置')}</button>
                </div>
            </div>
        `;

        const node = this._openSubScreen('lofSettingsSubScreen', inner);
        if (!node) return;
        document.getElementById('lofSettingsBack').onclick = () => this._closeSubScreen('lofSettingsSubScreen');
        document.getElementById('lofSettingsSave').onclick = () => this._saveSettings();
        document.getElementById('lofWriterMgrBtn').onclick = () => this.openWriterManager();
        document.getElementById('lofStyleMgrBtn').onclick = () => this.openStyleManager();
    },

    // ========== v2.171.0 文风管理（设置页入口、月读设置并入）==========
    // 内置款只能启停；自定义款（月读搬运 lof_style_yd_* / 新建 lof_style_custom_*）可删。
    // 删除被合集引用的文风无碍：_resolveCollectionStyle 查不到返回 null、章节回退作者个人文风/无文风（月读同款语义）。
    openStyleManager() {
        const node = this._openSubScreen('lofStyleMgrSubScreen', `
            <div class="lof-sub-bar">
                <button class="lof-sub-back" id="lofSMgrBack">‹</button>
                <div class="lof-sub-title">${I18n.t('lofter.style_mgr_title', '文风库')}</div>
                <span></span>
            </div>
            <div class="lof-writer-mgr-body" id="lofSMgrBody"></div>
        `);
        if (!node) return;
        document.getElementById('lofSMgrBack').onclick = () => this._closeSubScreen('lofStyleMgrSubScreen');
        this._renderStyleMgrList();
    },

    _renderStyleMgrList() {
        const body = document.getElementById('lofSMgrBody');
        if (!body) return;
        const styles = AppState.data.lofterData?.settings?.writingStyles || [];
        const isCustom = (s) => /^lof_style_(yd|custom)_/.test(s.id || '');
        body.innerHTML = styles.map(s => `
            <div class="lof-writer-row ${s.enabled ? '' : 'disabled'}" data-style-id="${s.id}">
                <div class="lof-writer-main">
                    <div class="lof-writer-name-row">
                        <span class="lof-writer-name">${this._escapeHtml(s.name)}</span>
                        ${isCustom(s) ? `<span class="lof-writer-type">${I18n.t('lofter.style_mgr_custom_badge', '自定义')}</span>` : ''}
                    </div>
                    <div class="lof-writer-tags">${this._escapeHtml(s.description || (s.rules || '').slice(0, 40))}</div>
                    <div class="lof-writer-actions">
                        <label class="lof-writer-toggle">
                            <input type="checkbox" class="lof-style-enable" ${s.enabled ? 'checked' : ''}>
                            <span>${I18n.t('lofter.style_mgr_enable', '可选')}</span>
                        </label>
                        ${isCustom(s) ? `<button class="lof-writer-btn lof-style-del">${I18n.t('lofter.style_mgr_del', '删除')}</button>` : ''}
                    </div>
                </div>
            </div>
        `).join('') + `
            <div class="lof-compose-hint-wrap">
                <label class="lof-compose-hint-label">${I18n.t('lofter.style_mgr_add', '新建自定义文风')}</label>
                <input type="text" id="lofSMgrName" class="lof-writer-edit-input" placeholder="${I18n.t('lofter.style_mgr_name_ph', '文风名（例：细水长流）')}">
                <textarea id="lofSMgrRules" rows="3" class="lof-compose-hint-textarea" placeholder="${I18n.t('lofter.style_mgr_rules_ph', '文风指令（喂给作者的写法要求、一两句话）')}"></textarea>
                <div class="lof-compose-submit-wrap">
                    <button class="lof-compose-submit" id="lofSMgrAdd">${I18n.t('lofter.style_mgr_save', '保存')}</button>
                </div>
            </div>
        `;
        const styleArr = AppState.data.lofterData.settings.writingStyles;
        body.querySelectorAll('.lof-writer-row').forEach(row => {
            const id = row.dataset.styleId;
            const toggle = row.querySelector('.lof-style-enable');
            if (toggle) toggle.onchange = () => {
                const s = styleArr.find(x => x.id === id);
                if (!s) return;
                s.enabled = toggle.checked;
                Utils.saveData();
                row.classList.toggle('disabled', !toggle.checked);
            };
            const del = row.querySelector('.lof-style-del');
            if (del) del.onclick = () => {
                const idx = styleArr.findIndex(x => x.id === id);
                if (idx < 0) return;
                styleArr.splice(idx, 1);
                Utils.saveData();
                this._renderStyleMgrList();
            };
        });
        document.getElementById('lofSMgrAdd').onclick = () => {
            const name = (document.getElementById('lofSMgrName')?.value || '').trim();
            const rules = (document.getElementById('lofSMgrRules')?.value || '').trim();
            if (!name || !rules) {
                Utils.showToast(I18n.t('lofter.style_mgr_name_required', '文风名和指令都要填'), 2500);
                return;
            }
            styleArr.push({ id: 'lof_style_custom_' + this._uuid(), name, description: '', rules, enabled: true });
            Utils.saveData();
            Utils.showToast(I18n.t('lofter.style_mgr_added', '✓ 已新建'), 2000);
            this._renderStyleMgrList();
        };
    },

    // ========== v2.141.0 文手管理（设置页入口）==========
    // 列出所有活跃 lofter 文手：编辑偏好/简介/昵称、启用停用(lofter.enabled)、删除(删号退圈、保留旧作)
    // NPC 与微博共用 weiboData.fanFriends，所有改动两边同步

    openWriterManager() {
        const node = this._openSubScreen('lofWriterMgrSubScreen', `
            <div class="lof-sub-bar">
                <button class="lof-sub-back" id="lofWMgrBack">‹</button>
                <div class="lof-sub-title">${I18n.t('lofter.writer_mgr_title', '文手 · NPC 管理')}</div>
                <span></span>
            </div>
            <div class="lof-writer-mgr-body" id="lofWMgrBody"></div>
        `);
        if (!node) return;
        document.getElementById('lofWMgrBack').onclick = () => this._closeSubScreen('lofWriterMgrSubScreen');
        this._renderWriterMgrList();
    },

    _renderWriterMgrList() {
        const body = document.getElementById('lofWMgrBody');
        if (!body) return;
        const writers = (AppState.data.weiboData?.fanFriends || []).filter(f =>
            this.LOFTER_ACTIVE_TYPES.includes(f.type)
        );
        // v2.211.0 新增入口（手动 + AI 补充）——空态也渲染：删光/删到只剩一两个时正是最需要它的时候
        const aiBusy = Utils.isLocked('lofter_npc_replenish');
        const actions = `<div class="lof-writer-mgr-actions">
            <button class="lof-writer-mgr-action-btn" id="lofWMgrAddBtn">${I18n.t('lofter.writer_add_btn', '＋ 手动新增')}</button>
            <button class="lof-writer-mgr-action-btn" id="lofWMgrAiBtn"${aiBusy ? ' disabled' : ''}>${aiBusy ? I18n.t('lofter.writer_ai_busy', '补充中…') : I18n.t('lofter.writer_ai_btn', 'AI 补充一批')}</button>
        </div>`;
        const bindActions = () => {
            const addBtn = document.getElementById('lofWMgrAddBtn');
            if (addBtn) addBtn.onclick = () => this.openWriterCreate();
            const aiBtn = document.getElementById('lofWMgrAiBtn');
            if (aiBtn) aiBtn.onclick = () => this._aiReplenishNpcs();
        };
        if (writers.length === 0) {
            body.innerHTML = actions + `<div class="lof-writer-mgr-empty">${I18n.t('lofter.writer_mgr_empty', '还没有中文圈文手。先在微博 / 放送局填充 CP 设定、刷新一次微博生成 NPC。')}</div>`;
            bindActions();
            return;
        }
        const intro = `<div class="lof-writer-mgr-intro">${I18n.t('lofter.writer_mgr_intro', '这里是中文圈（微博 / Lofter 共用）的全部 NPC —— 文手、画手、CP 粉、情报站都在。改偏好 / 文风、启用停用、删号退圈，微博那边同步生效。')}</div>`;
        body.innerHTML = intro + actions + writers.map(w => {
            const enabled = w.lofter?.enabled !== false;
            const tags = (w.contentTags || []).slice(0, 4).join('、') || I18n.t('lofter.writer_mgr_no_tags', '（无偏好标签）');
            const count = w.lofter?.articleCount || 0;
            return `
                <div class="lof-writer-row ${enabled ? '' : 'disabled'}" data-writer-id="${w.id}">
                    <div class="lof-writer-avatar" style="background:${w.avatarColor || '#1abc9c'}">${this._escapeHtml((w.name || '?')[0])}</div>
                    <div class="lof-writer-main">
                        <div class="lof-writer-name-row">
                            <span class="lof-writer-name">${this._escapeHtml(w.name || '?')}</span>
                            <span class="lof-writer-type">${this._writerTypeLabel(w.type)}</span>
                            <span class="lof-writer-count">${I18n.t('lofter.writer_mgr_count', { n: count })}</span>
                        </div>
                        <div class="lof-writer-tags">${this._escapeHtml(tags)}</div>
                        <div class="lof-writer-actions">
                            <label class="lof-writer-toggle">
                                <input type="checkbox" class="lof-writer-enable" ${enabled ? 'checked' : ''}>
                                <span>${I18n.t('lofter.writer_mgr_enable', '参与生成')}</span>
                            </label>
                            <button class="lof-writer-btn lof-writer-edit">${I18n.t('lofter.writer_mgr_edit', '编辑')}</button>
                            <button class="lof-writer-btn lof-writer-del">${I18n.t('lofter.writer_mgr_del', '删除')}</button>
                        </div>
                    </div>
                </div>
            `;
        }).join('');
        // 绑定事件（事件委托到每行）
        bindActions();
        body.querySelectorAll('.lof-writer-row').forEach(row => {
            const id = row.dataset.writerId;
            const toggle = row.querySelector('.lof-writer-enable');
            if (toggle) toggle.onchange = () => this._toggleWriterEnabled(id, toggle.checked);
            const editBtn = row.querySelector('.lof-writer-edit');
            if (editBtn) editBtn.onclick = () => this.openWriterEdit(id);
            const delBtn = row.querySelector('.lof-writer-del');
            if (delBtn) delBtn.onclick = () => this._confirmDeleteWriter(id);
        });
    },

    _toggleWriterEnabled(npcId, enabled) {
        const npc = (AppState.data.weiboData?.fanFriends || []).find(f => f.id === npcId);
        if (!npc) return;
        if (!npc.lofter) npc.lofter = {};
        npc.lofter.enabled = enabled;
        Utils.saveData();
        // 行变灰/恢复，不整列重渲染（保留 toggle 焦点）
        const row = document.querySelector(`.lof-writer-row[data-writer-id="${npcId}"]`);
        if (row) row.classList.toggle('disabled', !enabled);
        Utils.showToast(enabled
            ? I18n.t('lofter.writer_mgr_toast_enabled', '✓ 已启用、ta 会重新参与生成')
            : I18n.t('lofter.writer_mgr_toast_disabled', '✓ 已停用、自动刷新与随机点名不再选到 ta'), 2500);
    },

    // v2.211.0 手动新增 NPC——表单照 openWriterEdit 款、多一个类型选择（lofter 可见四类）。
    // 落库走微博权威源同款 schema（weibo.js _seedWeiboNpcs 落库处），再补 lofter:{} 子字段，微博侧同步可见。
    openWriterCreate() {
        const typeOptions = this.LOFTER_ACTIVE_TYPES.map(t =>
            `<option value="${t}">${this._writerTypeLabel(t)}</option>`).join('');
        const node = this._openSubScreen('lofWriterCreateSubScreen', `
            <div class="lof-sub-bar">
                <button class="lof-sub-back" id="lofWCreateBack">‹</button>
                <div class="lof-sub-title">${I18n.t('lofter.writer_create_title', '新增 NPC')}</div>
                <span></span>
            </div>
            <div class="lof-writer-edit-body">
                <div class="lof-compose-hint-wrap">
                    <label class="lof-compose-hint-label">${I18n.t('lofter.writer_edit_name', '昵称')}</label>
                    <input type="text" id="lofWCreateName" class="lof-writer-edit-input" placeholder="${I18n.t('lofter.writer_create_name_ph', '例：清水观流_避雷版')}">
                </div>
                <div class="lof-compose-hint-wrap">
                    <label class="lof-compose-hint-label">${I18n.t('lofter.writer_create_type', '类型')}</label>
                    <select id="lofWCreateType" class="lof-writer-edit-input">${typeOptions}</select>
                </div>
                <div class="lof-compose-hint-wrap">
                    <label class="lof-compose-hint-label">${I18n.t('lofter.writer_edit_bio', '简介')}</label>
                    <textarea id="lofWCreateBio" rows="2" class="lof-compose-hint-textarea"></textarea>
                </div>
                <div class="lof-compose-hint-wrap">
                    <label class="lof-compose-hint-label">${I18n.t('lofter.writer_edit_tags', '偏好（CP / 主题，顿号或逗号分隔）')}</label>
                    <textarea id="lofWCreateTags" rows="2" class="lof-compose-hint-textarea" placeholder="${I18n.t('lofter.writer_edit_tags_ph', '例：A×B、校园paro、HE')}"></textarea>
                </div>
                <div class="lof-compose-hint-wrap">
                    <label class="lof-compose-hint-label">${I18n.t('lofter.writer_edit_style', '文风（可选）')}</label>
                    <textarea id="lofWCreateStyle" rows="3" class="lof-compose-hint-textarea" placeholder="${I18n.t('lofter.writer_edit_style_ph', '想指定文风就写 / 复制一段进来，例：细腻克制、多用短句、心理描写细致、对白生活化')}"></textarea>
                </div>
                <div class="lof-compose-submit-wrap">
                    <button class="lof-compose-submit" id="lofWCreateSave">${I18n.t('lofter.writer_create_save', '创建')}</button>
                </div>
            </div>
        `);
        if (!node) return;
        document.getElementById('lofWCreateBack').onclick = () => this._closeSubScreen('lofWriterCreateSubScreen');
        document.getElementById('lofWCreateSave').onclick = () => {
            const name = (document.getElementById('lofWCreateName')?.value || '').trim();
            if (!name) {
                Utils.showToast(I18n.t('lofter.writer_edit_name_required', '昵称不能为空'), 2500);
                return;
            }
            const wd = AppState.data.weiboData;
            if (!wd) return;
            if (!Array.isArray(wd.fanFriends)) wd.fanFriends = [];
            if (wd.fanFriends.some(f => f.name === name)) {
                Utils.showToast(I18n.t('lofter.writer_create_dup', '已有同名 NPC、换个昵称吧'), 2500);
                return;
            }
            const type = document.getElementById('lofWCreateType')?.value || 'fan_writer';
            const tagsRaw = (document.getElementById('lofWCreateTags')?.value || '').trim();
            const handle = 'user_' + Utils.generateId().slice(0, 6);
            const followerBase = { fan_writer: [1000, 50000], fan_artist: [1000, 50000], cp_fan: [500, 30000], info_station: [2000, 60000] }[type] || [500, 20000];
            wd.fanFriends.push({
                id: 'wfan_' + Utils.generateId(),
                name,
                handle,
                bio: (document.getElementById('lofWCreateBio')?.value || '').trim(),
                avatarColor: (typeof Weibo !== 'undefined' && Weibo._randomAccountColor) ? Weibo._randomAccountColor() : '#1abc9c',
                type,
                contentTags: tagsRaw ? tagsRaw.split(/[、，,]/).map(s => s.trim()).filter(Boolean) : [],
                followed: false,
                verified: false,
                followerCount: followerBase[0] + Math.floor(Math.random() * (followerBase[1] - followerBase[0])),
                lofterHandle: type === 'fan_writer' ? handle : null,
                writingStyleId: null,
                writingStyle: (document.getElementById('lofWCreateStyle')?.value || '').trim(),
                officialRole: null,
                officialCharId: null,
                officialCharName: null,
                createdAt: Date.now()
            });
            this._migrateExistingNpcs();   // 补 lofter:{} 子字段（幂等）
            Utils.saveData();
            this._closeSubScreen('lofWriterCreateSubScreen');
            this._renderWriterMgrList();
            Utils.showToast(I18n.t('lofter.writer_create_done', '✓ 新 NPC 入驻中文圈（微博同步可见）'), 3000);
        };
    },

    // v2.211.0 AI 补充一批（4 个左右）——调微博权威源 Weibo.replenishNpcs（prompt 附现有名单防重名雷同）。
    // withLock 防连点、按钮 disabled 投影 isLocked（铁律）。
    async _aiReplenishNpcs() {
        if (typeof Weibo === 'undefined' || !Weibo.replenishNpcs) return;
        const r = await Utils.withLock('lofter_npc_replenish', async () => {
            const btn = document.getElementById('lofWMgrAiBtn');
            if (btn) { btn.disabled = true; btn.textContent = I18n.t('lofter.writer_ai_busy', '补充中…'); }
            try {
                return await Weibo.replenishNpcs(4);
            } catch (e) {
                Utils.showToast(e && e.message ? e.message : I18n.t('lofter.writer_ai_failed', '补充失败、请稍后再试'), 3000);
                return -1;
            }
        }, () => Utils.showToast(I18n.t('lofter.writer_ai_busy_toast', '正在补充中、稍等片刻'), 2000));
        if (!r.ran) return;                    // 锁被占：onBusy 已提示、不动 in-flight UI
        this._renderWriterMgrList();           // 锁已放——重渲（按钮恢复 + 新面孔上列表）
        if (r.value >= 0) {
            Utils.showToast(r.value > 0
                ? I18n.t('lofter.writer_ai_done', '✓ 新面孔入驻：{n} 位（微博同步可见）').replace('{n}', r.value)
                : I18n.t('lofter.writer_ai_none', '这批没生成出新面孔、请再试一次'), 3000);
        }
    },

    openWriterEdit(npcId) {
        const npc = (AppState.data.weiboData?.fanFriends || []).find(f => f.id === npcId);
        if (!npc) return;
        const tagsStr = (npc.contentTags || []).join('、');
        const node = this._openSubScreen('lofWriterEditSubScreen', `
            <div class="lof-sub-bar">
                <button class="lof-sub-back" id="lofWEditBack">‹</button>
                <div class="lof-sub-title">${I18n.t('lofter.writer_edit_title', '编辑文手')}</div>
                <span></span>
            </div>
            <div class="lof-writer-edit-body">
                <div class="lof-compose-hint-wrap">
                    <label class="lof-compose-hint-label">${I18n.t('lofter.writer_edit_name', '昵称')}</label>
                    <input type="text" id="lofWEditName" class="lof-writer-edit-input" value="${this._escapeHtml(npc.name || '')}">
                </div>
                <div class="lof-compose-hint-wrap">
                    <label class="lof-compose-hint-label">${I18n.t('lofter.writer_edit_bio', '简介')}</label>
                    <textarea id="lofWEditBio" rows="2" class="lof-compose-hint-textarea">${this._escapeHtml(npc.bio || '')}</textarea>
                </div>
                <div class="lof-compose-hint-wrap">
                    <label class="lof-compose-hint-label">${I18n.t('lofter.writer_edit_tags', '偏好（CP / 主题，顿号或逗号分隔）')}</label>
                    <textarea id="lofWEditTags" rows="2" class="lof-compose-hint-textarea" placeholder="${I18n.t('lofter.writer_edit_tags_ph', '例：A×B、校园paro、HE')}">${this._escapeHtml(tagsStr)}</textarea>
                    <div class="lof-settings-hint">${I18n.t('lofter.writer_edit_tags_hint', '这就是 ta 写文时的 CP / 题材倾向。雷拉郎配在这里改掉就行、改完立刻生效（微博那边也同步）。')}</div>
                </div>
                <div class="lof-compose-hint-wrap">
                    <label class="lof-compose-hint-label">${I18n.t('lofter.writer_edit_style', '文风（可选）')}</label>
                    <textarea id="lofWEditStyle" rows="3" class="lof-compose-hint-textarea" placeholder="${I18n.t('lofter.writer_edit_style_ph', '想指定文风就写 / 复制一段进来，例：细腻克制、多用短句、心理描写细致、对白生活化')}">${this._escapeHtml(npc.writingStyle || '')}</textarea>
                    <div class="lof-settings-hint">${I18n.t('lofter.writer_edit_style_hint', '一两句话描述 ta 的笔触就行、设了就在 ta 写文时生效。长篇合集若另选了合集文风、则以合集文风为准。')}</div>
                </div>
                <div class="lof-compose-submit-wrap">
                    <button class="lof-compose-submit" id="lofWEditSave">${I18n.t('lofter.writer_edit_save', '保存')}</button>
                </div>
            </div>
        `);
        if (!node) return;
        document.getElementById('lofWEditBack').onclick = () => this._closeSubScreen('lofWriterEditSubScreen');
        document.getElementById('lofWEditSave').onclick = () => {
            const name = (document.getElementById('lofWEditName')?.value || '').trim();
            const bio = (document.getElementById('lofWEditBio')?.value || '').trim();
            const tagsRaw = (document.getElementById('lofWEditTags')?.value || '').trim();
            if (!name) {
                Utils.showToast(I18n.t('lofter.writer_edit_name_required', '昵称不能为空'), 2500);
                return;
            }
            npc.name = name;
            npc.bio = bio;
            npc.contentTags = tagsRaw
                ? tagsRaw.split(/[、，,]/).map(s => s.trim()).filter(Boolean)
                : [];
            npc.writingStyle = (document.getElementById('lofWEditStyle')?.value || '').trim();
            Utils.saveData();
            this._closeSubScreen('lofWriterEditSubScreen');
            this._renderWriterMgrList();
            Utils.showToast(I18n.t('lofter.writer_edit_saved', '✓ 已保存'), 2000);
        };
    },

    _confirmDeleteWriter(npcId) {
        const npc = (AppState.data.weiboData?.fanFriends || []).find(f => f.id === npcId);
        if (!npc) return;
        const msg = I18n.t('lofter.writer_del_confirm', { name: npc.name || '?' });
        if (!confirm(msg)) return;
        // 删号退圈（②）：从共用名册移除（微博一起消失）；ta 名下的文章/合集保留、作者位显示「已注销作者」
        const wd = AppState.data.weiboData;
        if (wd && Array.isArray(wd.fanFriends)) {
            wd.fanFriends = wd.fanFriends.filter(f => f.id !== npcId);
        }
        const ld = AppState.data.lofterData;
        if (ld && Array.isArray(ld.followedAuthorIds)) {
            ld.followedAuthorIds = ld.followedAuthorIds.filter(id => id !== npcId);
        }
        Utils.saveData();
        this._renderWriterMgrList();
        Utils.showToast(I18n.t('lofter.writer_del_done', '✓ 已删号退圈、旧作仍保留（作者显示「已注销作者」）'), 3000);
    },

    _saveSettings() {
        const ld = AppState.data.lofterData;
        if (!ld) return;
        const autoGenEl = document.getElementById('lofSettingsAutoGen');
        const autoGenCountEl = document.getElementById('lofSettingsAutoGenCount');
        const defaultViewEl = document.getElementById('lofSettingsDefaultView');
        if (autoGenEl) ld.settings.autoGenOnNewPlot = autoGenEl.checked;
        if (autoGenCountEl) ld.settings.autoGenCount = Math.max(1, Math.min(5, parseInt(autoGenCountEl.value) || 2));
        if (defaultViewEl) ld.settings.defaultViewMode = defaultViewEl.value;
        const chapterLenEl = document.getElementById('lofSettingsChapterLen');
        if (chapterLenEl) ld.settings.chapterLength = chapterLenEl.value;
        Utils.saveData();
        Utils.showToast(I18n.t('lofter.toast_settings_saved', '✓ 设置已保存'));
        this._closeSubScreen('lofSettingsSubScreen');
    },

    // ========== 剧情更新自动生成（forum.js 的 hook 调用此函数）==========
    // plotSummary（v2.305.0）：forum-plot 拼好的「标题 — 正文前 120 字」，给短文当事实行（和微博同一份）
    async _autoGenerateOnPlot(count = 2, plotSummary = '') {
        const ld = AppState.data.lofterData;
        if (!ld) return;
        if (this._genLock || this._chapterLock) return;

        try {
            const collections = ld.collections || [];
            const writers = (AppState.data.weiboData?.fanFriends || []).filter(f =>
                f.lofter?.enabled !== false && f.type === 'fan_writer'
            );
            // 策略：① 合集池 < 2 + 有合格 writer → 创建新合集（占 1 次配额）
            //       ② 已有合集 → 给 1 个旧合集续章（占 1 次配额）
            //       ③ 剩余配额做短文批量生成
            let remaining = count;

            // ① 新合集
            let justCreatedId = null;
            if (remaining > 0 && collections.length < 2 && writers.length > 0) {
                const eligible = writers.filter(w => (w.lofter?.articleCount || 0) >= 1);
                if (eligible.length > 0) {
                    const picked = eligible[Math.floor(Math.random() * eligible.length)];
                    const created = await this._generateLofterCollection(picked);
                    if (created) justCreatedId = created.id;
                    remaining--;
                }
            }

            // ② 续章（v2.141.0 只续作者还在的合集、跳过已删号作者的旧合集，避免白占配额；
            //     v2.178.0 P2 2-4 改用 _getCollectionAuthor —— oneoff 合集派生虚拟作者可续，
            //     npc 合集作者已删号则 _getCollectionAuthor 返回 null 照样跳过，两个条件都保住）
            if (remaining > 0 && collections.length > 0) {
                // v2.305.0 跳过已完结（番外由玩家自己点「续写番外」）和本轮刚开的那本
                const liveCollections = (ld.collections || []).filter(c =>
                    !!this._getCollectionAuthor(c) && c.status !== 'finished' && c.id !== justCreatedId);
                if (liveCollections.length > 0) {
                    const target = liveCollections[Math.floor(Math.random() * liveCollections.length)];
                    if ((target.chapterCount || 0) < 10) {  // v2.73.9: 防 undefined（老存档合集没 chapterCount 字段、undefined < 10 是 false → 永远跳过续章）
                        await this._generateNextLofterChapter(target.id);
                        remaining--;
                    }
                }
            }

            // ③ 短文
            if (remaining > 0) {
                await this._generateLofterShorts(Math.max(3, remaining * 2), null, null, null, plotSummary ? { plotSummary } : null);
            }
        } catch (e) {
            console.warn('[Lofter autoGen on plot]', e);
        }
    },

    _renderCollectionChapterRow(article, currentReadingId, viewMode) {
        const isCurrent = article.id === currentReadingId;
        const currentBadge = isCurrent
            ? `<span class="lof-col-current-badge">${I18n.t('lofter.col_currently_reading', '当前在看')}</span>`
            : '';
        if (viewMode === 'grid') {
            return `
                <div class="lof-col-chapter-row lof-col-grid-card ${isCurrent ? 'current' : ''}" data-article-id="${article.id}">
                    ${currentBadge}
                    <div class="lof-col-grid-num">${article.chapterNum || ''}</div>
                    <div class="lof-col-grid-title">${this._escapeHtml(article.title || '（无标题）')}</div>
                </div>
            `;
        }
        // long 类型不显示 summary（summary 是 LLM 内部章节摘要、用户不可见、pixiv 同款）
        return `
            <div class="lof-col-chapter-row ${isCurrent ? 'current' : ''}" data-article-id="${article.id}">
                ${currentBadge}
                <div class="lof-col-chapter-title">${this._escapeHtml(article.title || '（无标题）')}</div>
                <div class="lof-col-chapter-meta">${article.stats?.hearts || 0} ${I18n.t('lofter.heat', '热度')}</div>
            </div>
        `;
    },

    // ========== 我的 tab（Phase 2a）==========
    renderMe() {
        const body = document.getElementById('lofter-body');
        if (!body) return;
        const ld = AppState.data.lofterData;
        if (!ld) return;

        // 默认占位昵称（隐私铁律：不用用户真名）；v2.181.0 抽到 _myNickname() 共享给评论区玩家发言用同一读法
        const nickname = this._myNickname();
        const avatarLetter = (nickname + '')[0] || 'P';
        // 4 数据
        const articleCount = 0;  // 用户没发文（沉浸感铁律：lofter 用户不发文 in MVP）
        const heatCount = 0;     // 没文章自然没热度
        const followerCount = 0; // 没文章没人关注
        const followingCount = (ld.followedAuthorIds || []).length;
        // 4 快捷入口
        const likesCount = (ld.myLikedArticleIds || []).length + (ld.myFavoritedArticleIds || []).length;
        const subscribedCount = (ld.subscribedTags || []).length + (ld.subscribedCollectionIds || []).length;
        const footprintCount = (ld.myFootprintArticleIds || []).length;
        const readLaterCount = (ld.myReadLaterArticleIds || []).length;
        // 最近订阅更新（如果有 collection 更新）
        const latestUpdateNotif = this._getLatestUpdateNotif();

        body.innerHTML = `
            <div class="lof-me">
                <div class="lof-me-head">
                    <div class="lof-me-avatar" style="background:#1abc9c">${this._escapeHtml(avatarLetter)}</div>
                    <div class="lof-me-meta">
                        <div class="lof-me-name">${this._escapeHtml(nickname)}</div>
                        ${(AppState.data.userProfile && AppState.data.userProfile.bio) ? `<div class="lof-me-bio">${this._escapeHtml(AppState.data.userProfile.bio)}</div>` : ''}
                    </div>
                    <button class="lof-me-edit" onclick="Lofter.openEditProfile()" aria-label="edit">
                        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>
                    </button>
                </div>
                <div class="lof-me-stats">
                    <div class="lof-me-stat">
                        <div class="lof-me-stat-num">${articleCount}</div>
                        <div class="lof-me-stat-label">${I18n.t('lofter.stat_articles', '文章')}</div>
                    </div>
                    <div class="lof-me-stat">
                        <div class="lof-me-stat-num">${heatCount}</div>
                        <div class="lof-me-stat-label">${I18n.t('lofter.stat_heat', '热度')}</div>
                    </div>
                    <div class="lof-me-stat">
                        <div class="lof-me-stat-num">${followerCount}</div>
                        <div class="lof-me-stat-label">${I18n.t('lofter.stat_followers', '粉丝')}</div>
                    </div>
                    <div class="lof-me-stat lof-me-stat-link" id="lofMeFollowingStat" role="button">
                        <div class="lof-me-stat-num">${followingCount}</div>
                        <div class="lof-me-stat-label">${I18n.t('lofter.stat_following', '关注')}</div>
                    </div>
                </div>
                <div class="lof-me-entries">
                    <button class="lof-me-entry" onclick="Lofter.openLikesSubScreen()">
                        <div class="lof-me-entry-icon lof-entry-heart">
                            <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><path d="M12 21l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.18z"/></svg>
                        </div>
                        <div class="lof-me-entry-label">${I18n.t('lofter.entry_likes', '喜欢/收藏')}</div>
                        ${likesCount > 0 ? `<div class="lof-me-entry-badge">+${likesCount}</div>` : ''}
                    </button>
                    <button class="lof-me-entry" onclick="Lofter.switchTab('follow'); Lofter._followSubTab='subscribed'; Lofter.renderTopBar(); Lofter.renderFollow();">
                        <div class="lof-me-entry-icon lof-entry-bookmark">
                            <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>
                        </div>
                        <div class="lof-me-entry-label">${I18n.t('lofter.entry_subscriptions', '我的订阅')}</div>
                        ${subscribedCount > 0 ? `<div class="lof-me-entry-badge">+${subscribedCount}</div>` : ''}
                    </button>
                    <button class="lof-me-entry" onclick="Lofter.openFootprintSubScreen()">
                        <div class="lof-me-entry-icon lof-entry-foot">
                            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
                        </div>
                        <div class="lof-me-entry-label">${I18n.t('lofter.entry_footprint', '我的足迹')}</div>
                    </button>
                    <button class="lof-me-entry" onclick="Lofter.openReadLaterSubScreen()">
                        <div class="lof-me-entry-icon lof-entry-readlater">
                            <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8" fill="none" stroke="white" stroke-width="2"/></svg>
                        </div>
                        <div class="lof-me-entry-label">${I18n.t('lofter.entry_read_later', '稍后再看')}</div>
                        ${readLaterCount > 0 ? `<div class="lof-me-entry-badge">${readLaterCount}</div>` : ''}
                    </button>
                </div>
                ${latestUpdateNotif ? `
                    <div class="lof-me-update-banner" data-article-id="${this._escapeHtml(latestUpdateNotif.articleId)}">
                        <div class="lof-me-update-avatar" style="background:${latestUpdateNotif.color}">${latestUpdateNotif.letter}</div>
                        <div class="lof-me-update-text">${this._escapeHtml(latestUpdateNotif.text)}</div>
                        <div class="lof-me-update-arrow">›</div>
                    </div>
                ` : ''}
                <div class="lof-me-section">
                    <div class="lof-me-section-title">${I18n.t('lofter.me_section_messages', '我的消息')}</div>
                    <div class="lof-me-msg-grid">
                        ${this._renderMeMsgItem('heart', '收到的喜欢', 'lofter.msg_received_likes', 'likes')}
                        ${this._renderMeMsgItem('chat-bubble', '评论', 'lofter.msg_comments', 'comments')}
                        ${this._renderMeMsgItem('chat', '聊天', 'lofter.msg_chats', 'chats')}
                        ${this._renderMeMsgItem('bell', '通知', 'lofter.msg_notifications', 'notifications')}
                    </div>
                </div>
            </div>
        `;

        // L拿3 关注数 → 关注页（关注子 tab）
        const followingStat = body.querySelector('#lofMeFollowingStat');
        if (followingStat) followingStat.onclick = () => {
            this._followSubTab = 'following';
            this.switchTab('follow');
        };
        // 我的消息四宫格（聊天这次不做、仍是提示）
        body.querySelectorAll('.lof-me-msg-item[data-msg]').forEach(btn => {
            btn.onclick = () => {
                const m = btn.dataset.msg;
                if (m === 'likes') this._openMsgLikes();
                else if (m === 'comments') this._openMsgComments();
                else if (m === 'notifications') this._openMsgNotifications();
                else Utils.showToast(I18n.t('lofter.toast_msg_coming_soon', '消息功能 Phase 4 上线'));
            };
        });

        // v2.73.9: update banner 走 addEventListener + data-attr，避免 inline onclick 拼字符串
        const updateBanner = body.querySelector('.lof-me-update-banner');
        if (updateBanner) {
            updateBanner.onclick = () => {
                const id = updateBanner.dataset.articleId;
                if (id) this.openArticleDetail(id);
            };
        }
    },

    _renderMeMsgItem(iconKey, fallbackLabel, i18nKey, msgKey) {
        const icons = {
            heart: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>',
            'chat-bubble': '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>',
            chat: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>',
            bell: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>'
        };
        return `
            <button class="lof-me-msg-item" data-msg="${msgKey}">
                <div class="lof-me-msg-icon">${icons[iconKey] || ''}</div>
                <div class="lof-me-msg-label">${I18n.t(i18nKey, fallbackLabel)}</div>
            </button>
        `;
    },

    // 最近订阅更新横幅：取「通知」列表的第一条（两处同一口径）
    _getLatestUpdateNotif() {
        const first = this._collectionUpdateNotifs()[0];
        if (!first) return null;
        const c = first.collection;
        return {
            text: I18n.t('lofter.update_notif_text', { name: c.name }),
            color: c.coverColor || '#1abc9c',
            letter: ((c.name || '')[0] || 'C'),
            articleId: first.article.id  // v2.73.9: 不再返回拼好的 onclick 字符串、由 render 入口绑 addEventListener
        };
    },

    // ========== 我的消息（L21 / L22 / L24，全部从现有数据推出来、不调模型）==========

    // L24 通知：只有「订阅的合集更新了」一种。订阅的合集里、订阅之后发的章节，新的在前；
    // 老存档的订阅没有记订阅时间 → 这本合集的章节全列（和原来横幅的口径一致）。
    _collectionUpdateNotifs(limit = 50) {
        const ld = AppState.data.lofterData;
        if (!ld) return [];
        const subIds = Array.isArray(ld.subscribedCollectionIds) ? ld.subscribedCollectionIds : [];
        if (!subIds.length) return [];
        const subAt = (ld.subscribedCollectionAt && typeof ld.subscribedCollectionAt === 'object') ? ld.subscribedCollectionAt : {};
        const cols = new Map((ld.collections || []).filter(c => c && subIds.includes(c.id)).map(c => [c.id, c]));
        return (ld.articles || [])
            .filter(a => a && a.collectionId && cols.has(a.collectionId)
                && (a.createdAt || 0) >= (Number(subAt[a.collectionId]) || 0))
            .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
            .slice(0, limit)
            .map(a => ({ article: a, collection: cols.get(a.collectionId) }));
    },

    _openMsgNotifications() {
        const list = this._collectionUpdateNotifs();
        const listHtml = list.length
            ? `<div class="lof-sub-list">${list.map(({ article, collection }) => `
                <div class="lof-sub-col-row lof-msg-row" data-article-id="${this._escapeHtml(article.id)}">
                    <div class="lof-sub-col-cover" style="background:${collection.coverColor || '#1abc9c'}">${this._escapeHtml((collection.name || '?')[0])}</div>
                    <div class="lof-sub-col-meta">
                        <div class="lof-msg-text">${this._escapeHtml(I18n.t('lofter.notif_col_update', { name: collection.name || '', n: article.chapterNum || '?' }))}</div>
                        <div class="lof-msg-quote">${this._escapeHtml(article.title || I18n.t('lofter.untitled', '（无标题）'))}</div>
                        <div class="lof-sub-col-stats">${this._formatTime(article.createdAt)}</div>
                    </div>
                </div>`).join('')}</div>`
            : `<div class="lof-sub-empty">${I18n.t('lofter.notif_empty', '暂时没有新通知')}</div>`;
        this._openMsgSubScreen('lofMsgNotifSubScreen', I18n.t('lofter.msg_notifications', '通知'), listHtml);
    },

    // L22 评论：作者对「我的评论」的回复。直接从各篇 commentsList 推出来（回复带 replyToCommentId + isOpReply），
    // 所以老存档里已经有的回复自动回溯、不用迁移。生成中的占位（_loading）不算。
    _commentReplies() {
        const ld = AppState.data.lofterData;
        if (!ld) return [];
        const out = [];
        (ld.articles || []).forEach(article => {
            const list = Array.isArray(article?.commentsList) ? article.commentsList : [];
            const mine = new Map(list.filter(c => c && c.from === 'me' && c.id).map(c => [c.id, c]));
            if (!mine.size) return;
            list.forEach(c => {
                if (!c || c._loading || c.from === 'me' || !c.isOpReply) return;
                const my = mine.get(c.replyToCommentId);
                if (my) out.push({ article, reply: c, myComment: my });
            });
        });
        return out.sort((a, b) => (b.reply.createdAt || 0) - (a.reply.createdAt || 0));
    },

    _openMsgComments() {
        const fans = AppState.data.weiboData?.fanFriends || [];
        const list = this._commentReplies();
        const listHtml = list.length
            ? `<div class="lof-sub-list">${list.map(({ article, reply, myComment }) => {
                const npc = reply.npcId ? fans.find(f => f.id === reply.npcId) : null;
                const gone = !!reply.npcId && !npc;   // 有 id 却查不到人 = 已删号，和评论区一样不露原名
                const name = gone ? I18n.t('lofter.deleted_author', '已注销作者') : (npc?.name || reply.author || I18n.t('lofter.deleted_author', '已注销作者'));
                const color = gone ? '#bcbcc4' : (npc?.avatarColor || this._colorFromString(name));
                const title = article.title || String(article.content || '').replace(/\s+/g, ' ').slice(0, 20);
                return `
                <div class="lof-sub-col-row lof-msg-row" data-article-id="${this._escapeHtml(article.id)}">
                    <div class="lof-sub-col-cover lof-round-cover" style="background:${color}">${this._escapeHtml((name || '?')[0])}</div>
                    <div class="lof-sub-col-meta">
                        <div class="lof-sub-col-name">${this._escapeHtml(name)} <span class="lof-msg-action">${I18n.t('lofter.msg_replied_you', '回复了你的评论')}</span></div>
                        <div class="lof-msg-text">${this._escapeHtml(reply.content || '')}</div>
                        <div class="lof-msg-quote">${this._escapeHtml(myComment.content || '')}</div>
                        <div class="lof-sub-col-stats">${this._formatTime(reply.createdAt)}${title ? ' · ' + this._escapeHtml(title) : ''}</div>
                    </div>
                </div>`;
            }).join('')}</div>`
            : `<div class="lof-sub-empty">${I18n.t('lofter.msg_comments_empty', '还没有收到评论')}</div>`;
        this._openMsgSubScreen('lofMsgCommentsSubScreen', I18n.t('lofter.msg_comments', '评论'), listHtml);
    },

    // L21 收到的喜欢：用户在 Lofter 里不发文，目前没有「我的文章被喜欢」的数据来源 → 只显示空状态（不发明后台机制）
    _openMsgLikes() {
        this._openMsgSubScreen('lofMsgLikesSubScreen', I18n.t('lofter.msg_received_likes', '收到的喜欢'),
            `<div class="lof-sub-empty">${I18n.t('lofter.msg_likes_empty', '还没有收到喜欢')}</div>`);
    },

    _openMsgSubScreen(id, title, listHtml) {
        const node = this._openSubScreen(id, `
            <div class="lof-sub-bar">
                <button class="lof-sub-back" data-back="1">‹</button>
                <div class="lof-sub-title">${this._escapeHtml(title)}</div>
                <span></span>
            </div>
            <div class="lof-sub-scroll">${listHtml}</div>
        `);
        if (!node) return null;
        const back = node.querySelector('[data-back]');
        if (back) back.onclick = () => this._closeSubScreen(id);
        node.querySelectorAll('.lof-msg-row[data-article-id]').forEach(row => {
            row.onclick = () => this.openArticleDetail(row.dataset.articleId);
        });
        return node;
    },

    // ========== L11 全部标签：已有文章里出现过的所有标签（按篇数排），点进 Tag 页 ==========
    _allTags() {
        const ld = AppState.data.lofterData || {};
        const counts = new Map();
        (ld.articles || []).forEach(a => {
            if (!a || a.isInvalid) return;
            new Set(a.tags || []).forEach(t => {
                if (!t) return;
                counts.set(t, (counts.get(t) || 0) + 1);
            });
        });
        return [...counts.entries()]
            .map(([tag, count]) => ({ tag, count }))
            .sort((x, y) => (y.count - x.count) || String(x.tag).localeCompare(String(y.tag)));
    },

    _openAllTags() {
        const ld = AppState.data.lofterData || {};
        const subscribed = new Set(ld.subscribedTags || []);
        const tags = this._allTags();
        const listHtml = tags.length
            ? `<div class="lof-sub-list">${tags.map(({ tag, count }) => `
                <div class="lof-sub-col-row lof-all-tag-row" data-tag="${this._escapeHtml(tag)}">
                    <div class="lof-sub-col-meta">
                        <div class="lof-sub-col-name"># ${this._escapeHtml(tag)}</div>
                        <div class="lof-sub-col-stats">${I18n.t('lofter.article_count', { n: count })}${subscribed.has(tag) ? ' · ' + I18n.t('lofter.btn_subscribed', '已订阅') : ''}</div>
                    </div>
                    <div class="lof-sub-tag-arrow">›</div>
                </div>`).join('')}</div>`
            : `<div class="lof-sub-empty">${I18n.t('lofter.all_tags_empty', '还没有任何标签')}</div>`;
        const node = this._openSubScreen('lofAllTagsSubScreen', `
            <div class="lof-sub-bar">
                <button class="lof-sub-back" id="lofAllTagsBack">‹</button>
                <div class="lof-sub-title">${I18n.t('lofter.filter_all_tags', '全部标签')}</div>
                <span></span>
            </div>
            <div class="lof-sub-scroll">${listHtml}</div>
        `);
        if (!node) return;
        document.getElementById('lofAllTagsBack').onclick = () => this._closeSubScreen('lofAllTagsSubScreen');
        node.querySelectorAll('.lof-all-tag-row').forEach(row => {
            row.onclick = () => { if (row.dataset.tag) this.openTagDetail(row.dataset.tag); };
        });
    },

    // ========== Phase 2b: 喜欢/收藏 / 足迹 / 稍后再看 sub-screens ==========

    openLikesSubScreen(initTab = 'liked') {
        this._likesSubTab = initTab;
        this._renderLikesSubScreen();
    },

    _renderLikesSubScreen() {
        const ld = AppState.data.lofterData;
        if (!ld) return;
        const tab = this._likesSubTab || 'liked';
        const ids = tab === 'liked'
            ? (ld.myLikedArticleIds || [])
            : (ld.myFavoritedArticleIds || []);
        const viewMode = ld.settings?.defaultViewMode || 'grid';

        const inner = `
            <div class="lof-sub-bar">
                <button class="lof-sub-back" id="lofLikesBack">‹</button>
                <div class="lof-sub-tabs">
                    <button class="lof-sub-tab ${tab === 'liked' ? 'active' : ''}" data-tab="liked">${I18n.t('lofter.my_liked', '我的喜欢')}</button>
                    <button class="lof-sub-tab ${tab === 'favorited' ? 'active' : ''}" data-tab="favorited">${I18n.t('lofter.my_favorited', '我的收藏')}</button>
                </div>
                <button class="lof-sub-search" id="lofLikesSearch" aria-label="search">
                    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
                </button>
            </div>
            <div class="lof-sub-meta">
                <span class="lof-sub-count">${I18n.t('lofter.article_count', { n: ids.length })}</span>
                <button class="lof-view-toggle" id="lofLikesViewToggle" aria-label="toggle view">
                    ${this._viewToggleIcon(viewMode)}
                </button>
            </div>
            <div class="lof-sub-body" id="lofLikesBody">
                ${this._renderArticleListByMonth(ids, viewMode)}
            </div>
        `;

        const node = this._openSubScreen('lofLikesSubScreen', inner);
        if (!node) return;
        document.getElementById('lofLikesBack').onclick = () => this._closeSubScreen('lofLikesSubScreen');
        node.querySelectorAll('.lof-sub-tab').forEach(btn => {
            btn.onclick = () => {
                this._likesSubTab = btn.dataset.tab;
                this._closeSubScreen('lofLikesSubScreen');
                this._renderLikesSubScreen();
            };
        });
        document.getElementById('lofLikesViewToggle').onclick = () => this._toggleViewMode('lofLikesSubScreen');
        // L拿8：只在当前这一栏（我的喜欢 / 我的收藏）里搜
        const likesSearch = document.getElementById('lofLikesSearch');
        if (likesSearch) likesSearch.onclick = () => this.openSearch('', { idScope: tab });
        node.querySelectorAll('.lof-article-thumb, .lof-article-list-row').forEach(el => {
            el.onclick = () => {
                const id = el.dataset.articleId;
                if (id) this.openArticleDetail(id);
            };
        });
    },

    openFootprintSubScreen() {
        const ld = AppState.data.lofterData;
        if (!ld) return;
        const ids = ld.myFootprintArticleIds || [];
        const viewMode = ld.settings?.defaultViewMode || 'list';

        const inner = `
            <div class="lof-sub-bar">
                <button class="lof-sub-back" id="lofFootBack">‹</button>
                <div class="lof-sub-title">${I18n.t('lofter.entry_footprint', '我的足迹')}</div>
                <button class="lof-sub-clear" id="lofFootClear">${I18n.t('lofter.btn_clear', '清空')}</button>
            </div>
            <div class="lof-sub-meta">
                <span class="lof-sub-count">${I18n.t('lofter.article_count', { n: ids.length })}</span>
                <button class="lof-view-toggle" id="lofFootViewToggle" aria-label="toggle view">
                    ${this._viewToggleIcon(viewMode)}
                </button>
            </div>
            <div class="lof-sub-body" id="lofFootBody">
                ${this._renderArticleListByMonth(ids, viewMode, /* preserveOrder */ true)}
            </div>
        `;

        const node = this._openSubScreen('lofFootprintSubScreen', inner);
        if (!node) return;
        document.getElementById('lofFootBack').onclick = () => this._closeSubScreen('lofFootprintSubScreen');
        document.getElementById('lofFootClear').onclick = () => {
            if (confirm(I18n.t('lofter.confirm_clear_footprint', '确定要清空浏览记录吗？'))) {
                ld.myFootprintArticleIds = [];
                Utils.saveData();
                this._closeSubScreen('lofFootprintSubScreen');
                this.openFootprintSubScreen();
            }
        };
        document.getElementById('lofFootViewToggle').onclick = () => this._toggleViewMode('lofFootprintSubScreen');
        node.querySelectorAll('.lof-article-thumb, .lof-article-list-row').forEach(el => {
            el.onclick = () => {
                const id = el.dataset.articleId;
                if (id) this.openArticleDetail(id);
            };
        });
    },

    openReadLaterSubScreen() {
        const ld = AppState.data.lofterData;
        if (!ld) return;
        const ids = ld.myReadLaterArticleIds || [];
        const viewMode = ld.settings?.defaultViewMode || 'list';

        const inner = `
            <div class="lof-sub-bar">
                <button class="lof-sub-back" id="lofRLBack">‹</button>
                <div class="lof-sub-title">${I18n.t('lofter.entry_read_later', '稍后再看')}</div>
                <span></span>
            </div>
            <div class="lof-sub-meta">
                <span class="lof-sub-count">${I18n.t('lofter.article_count', { n: ids.length })}</span>
                <button class="lof-view-toggle" id="lofRLViewToggle" aria-label="toggle view">
                    ${this._viewToggleIcon(viewMode)}
                </button>
            </div>
            <div class="lof-sub-body" id="lofRLBody">
                ${this._renderArticleListByMonth(ids, viewMode, /* preserveOrder */ true)}
            </div>
        `;

        const node = this._openSubScreen('lofReadLaterSubScreen', inner);
        if (!node) return;
        document.getElementById('lofRLBack').onclick = () => this._closeSubScreen('lofReadLaterSubScreen');
        document.getElementById('lofRLViewToggle').onclick = () => this._toggleViewMode('lofReadLaterSubScreen');
        node.querySelectorAll('.lof-article-thumb, .lof-article-list-row').forEach(el => {
            el.onclick = () => {
                const id = el.dataset.articleId;
                if (id) this.openArticleDetail(id);
            };
        });
    },

    _viewToggleIcon(mode) {
        // 当前是 grid → 显示 list icon；当前是 list → 显示 grid icon
        if (mode === 'grid') {
            return '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>';
        }
        return '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/></svg>';
    },

    _toggleViewMode(subScreenId) {
        const ld = AppState.data.lofterData;
        if (!ld?.settings) return;
        ld.settings.defaultViewMode = ld.settings.defaultViewMode === 'grid' ? 'list' : 'grid';
        Utils.saveData();
        // 重新打开对应的 sub-screen
        this._closeSubScreen(subScreenId);
        if (subScreenId === 'lofLikesSubScreen') this._renderLikesSubScreen();
        else if (subScreenId === 'lofFootprintSubScreen') this.openFootprintSubScreen();
        else if (subScreenId === 'lofReadLaterSubScreen') this.openReadLaterSubScreen();
    },

    // 共用：按月分组渲染文章列表
    // preserveOrder: 浏览历史 / 稍后再看 保持 ids 数组顺序；喜欢/收藏按 createdAt desc 排
    _renderArticleListByMonth(ids, viewMode = 'grid', preserveOrder = false) {
        const ld = AppState.data.lofterData;
        if (!ld || ids.length === 0) {
            return `<div class="lof-sub-empty">${I18n.t('lofter.sub_empty', '空空如也、快去刷文吧')}</div>`;
        }

        // 把 ids 转成 article 对象、丢失的 fallback 成"已失效"占位
        const items = ids.map(id => {
            const a = (ld.articles || []).find(x => x.id === id);
            if (!a) {
                return { id, isInvalid: true, _resolvedAt: Date.now() };
            }
            return a;
        });

        // 排序
        let sortedItems;
        if (preserveOrder) {
            sortedItems = items;
        } else {
            sortedItems = items.slice().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
        }

        // 按月分组（用 createdAt、失效卡用 _resolvedAt 兜底）
        const groups = new Map();
        sortedItems.forEach(item => {
            const ts = item.createdAt || item._resolvedAt || Date.now();
            const d = new Date(ts);
            const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
            if (!groups.has(key)) groups.set(key, { ts, items: [] });
            groups.get(key).items.push(item);
        });

        const groupKeys = [...groups.keys()].sort((a, b) => b.localeCompare(a));
        return groupKeys.map(key => {
            const g = groups.get(key);
            const ymLabel = this._formatMonthYear(g.ts);
            const cards = viewMode === 'grid'
                ? `<div class="lof-grid">${g.items.map(it => this._renderArticleThumb(it)).join('')}</div>`
                : `<div class="lof-list">${g.items.map(it => this._renderArticleListRow(it)).join('')}</div>`;
            return `
                <div class="lof-month-group">
                    <div class="lof-month-head">
                        <span class="lof-month-label">${this._escapeHtml(ymLabel)}</span>
                        <span class="lof-month-count">${I18n.t('lofter.month_n_articles', { n: g.items.length })}</span>
                    </div>
                    ${cards}
                </div>
            `;
        }).join('');
    },

    _renderArticleThumb(item) {
        if (item.isInvalid) {
            return `
                <div class="lof-article-thumb lof-article-invalid">
                    <div class="lof-article-invalid-text">${I18n.t('lofter.article_invalid', '该文章已失效')}</div>
                </div>
            `;
        }
        const angleHash = (item.id || '').split('').reduce((s, c) => s + c.charCodeAt(0), 0);
        const colorBg = ['#ffd6e0', '#d6e8ff', '#e3d6ff', '#fff0d6', '#d6ffe6', '#ffeaa7'][angleHash % 6];
        // 有图卡 / 无图文字卡 两套
        if (item.hasImages) {
            return `
                <div class="lof-article-thumb lof-article-thumb-img" data-article-id="${item.id}" style="background:${colorBg}">
                    ${(item.image && typeof CnImage !== 'undefined') ? CnImage.frameHtml('lofter', item, 'thumb') : ''}${item.imageCount > 1 ? `<div class="lof-thumb-multi-badge">${item.imageCount}</div>` : ''}
                </div>
            `;
        }
        return `
            <div class="lof-article-thumb lof-article-thumb-text" data-article-id="${item.id}">
                <div class="lof-thumb-text-title">${this._escapeHtml(item.title || (item.content || '').slice(0, 30) || '（无标题）')}</div>
            </div>
        `;
    },

    _renderArticleListRow(item) {
        if (item.isInvalid) {
            return `
                <div class="lof-article-list-row lof-article-invalid">
                    <div class="lof-article-invalid-text">${I18n.t('lofter.article_invalid', '该文章已失效')}</div>
                </div>
            `;
        }
        const title = item.title || (item.content || '').slice(0, 50) || '（无标题）';
        const summary = item.summary || (item.content || '').slice(0, 80);
        return `
            <div class="lof-article-list-row" data-article-id="${item.id}">
                <div class="lof-list-row-title">${this._escapeHtml(title)}</div>
                ${summary ? `<div class="lof-list-row-summary">${this._escapeHtml(summary)}</div>` : ''}
            </div>
        `;
    },

    // ========== 本地搜索（v2.206.0 可玩性A档收尾·纯前端过滤零LLM）==========
    // 纯函数：只读 AppState、无副作用（tests/lofter-search.test.js 钉行为）。
    // 注意：_searchResults 池（本文件顶部 State）是给将来 LLM 生成式搜索预留的，本地过滤不用它、不动它。
    // tagScope（圈内搜）：只返回 tags 含 tagScope 的圈内命中文章，tags/collections 恒空——
    // 「圈内搜」语义就是搜该 tag 圈子里的文章，不混入全站 tag/合集。
    _searchLocal(query, opts = {}) {
        const q = (query || '').trim().toLowerCase();
        if (!q) return { tags: [], articles: [], collections: [] };
        const ld = AppState.data.lofterData || {};
        const arts = (ld.articles || []).filter(a => a && !a.isInvalid);
        const hitArticle = a => [a.title, a.summary, a.content, a.authorName, ...(a.tags || [])]
            .some(f => (f || '').toLowerCase().includes(q));
        // L拿8 喜欢/收藏页的搜索：只在我的喜欢（liked）或我的收藏（favorited）里搜文章
        if (opts.idScope === 'liked' || opts.idScope === 'favorited') {
            const ids = new Set((opts.idScope === 'liked' ? ld.myLikedArticleIds : ld.myFavoritedArticleIds) || []);
            return {
                tags: [], collections: [],
                articles: arts.filter(a => ids.has(a.id)).filter(hitArticle).sort((x, y) => (y.createdAt || 0) - (x.createdAt || 0))
            };
        }
        if (opts.tagScope) {
            const inScope = arts.filter(a => (a.tags || []).includes(opts.tagScope));
            return {
                tags: [], collections: [],
                articles: inScope.filter(hitArticle).sort((x, y) => (y.createdAt || 0) - (x.createdAt || 0))
            };
        }
        const tagSet = new Set();
        arts.forEach(a => (a.tags || []).forEach(t => { if ((t || '').toLowerCase().includes(q)) tagSet.add(t); }));
        return {
            tags: [...tagSet],
            articles: arts.filter(hitArticle).sort((x, y) => (y.createdAt || 0) - (x.createdAt || 0)),
            collections: (ld.collections || [])
                .filter(c => c && [c.name, c.description, c.authorName].some(f => (f || '').toLowerCase().includes(q)))
                .sort((x, y) => (y.updatedAt || 0) - (x.updatedAt || 0))
        };
    },

    openSearch(initialQuery = '', opts = {}) {
        const idScope = (opts.idScope === 'liked' || opts.idScope === 'favorited') ? opts.idScope : null;
        const tagScope = idScope ? null : (opts.tagScope || null);
        const scope = idScope ? { idScope } : (tagScope ? { tagScope } : {});
        const placeholder = idScope === 'liked' ? I18n.t('lofter.search_placeholder_liked', '搜我的喜欢…')
            : idScope === 'favorited' ? I18n.t('lofter.search_placeholder_favorited', '搜我的收藏…')
            : tagScope ? I18n.t('lofter.search_placeholder_scope', '圈内搜文章…')
            : I18n.t('lofter.search_placeholder', '搜 tag、文章、合集…');
        this._openSubScreen('lofSearchSubScreen', `
            <div class="lof-tag-bar">
                <button class="lof-sub-back" id="lofSearchBack">‹</button>
                <div class="lof-search-box">
                    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
                    ${tagScope ? `<span class="lof-search-scope">${this._escapeHtml(tagScope)}</span>` : ''}
                    <input id="lofSearchInput" type="text" placeholder="${placeholder}">
                    <button id="lofSearchClear" style="display:none" aria-label="clear">✕</button>
                </div>
            </div>
            <div class="lof-search-results" id="lofSearchResults"></div>
        `);
        document.getElementById('lofSearchBack').onclick = () => this._closeSubScreen('lofSearchSubScreen');
        const input = document.getElementById('lofSearchInput');
        const clearBtn = document.getElementById('lofSearchClear');
        input.oninput = () => {
            clearTimeout(this._searchDebounce);
            clearBtn.style.display = input.value ? 'block' : 'none';
            this._searchDebounce = setTimeout(() => this._renderSearchResults(input.value, scope), 150);
        };
        clearBtn.onclick = () => { input.value = ''; clearBtn.style.display = 'none'; this._renderSearchResults('', scope); input.focus(); };
        if (initialQuery) { input.value = initialQuery; clearBtn.style.display = 'block'; }
        this._renderSearchResults(initialQuery, scope);
        input.focus();
    },

    // content 命中处前后各 ~30 字摘录；未命中（如只中 title/tag）取开头 60 字
    _searchSnippet(content, qLower) {
        const c = content || '';
        const idx = c.toLowerCase().indexOf(qLower);
        if (idx < 0) return c.slice(0, 60);
        const start = Math.max(0, idx - 30);
        const end = Math.min(c.length, idx + qLower.length + 30);
        return (start > 0 ? '…' : '') + c.slice(start, end) + (end < c.length ? '…' : '');
    },

    // scope：{ tagScope } 圈内搜 / { idScope } 喜欢·收藏里搜 / 旧调用传字符串 = tagScope
    _renderSearchResults(query, scope) {
        const box = document.getElementById('lofSearchResults');
        if (!box) return;
        const opts = (scope && typeof scope === 'object') ? scope : { tagScope: scope || null };
        const q = (query || '').trim();
        if (!q) {
            box.innerHTML = `<div class="lof-search-empty">${opts.idScope
                ? I18n.t('lofter.search_hint_mine', '输入关键词，搜标题、正文、作者、标签')
                : I18n.t('lofter.search_hint', '输入关键词，搜 tag、文章、合集')}</div>`;
            return;
        }
        const r = this._searchLocal(q, opts);
        if (!r.tags.length && !r.articles.length && !r.collections.length) {
            box.innerHTML = `<div class="lof-search-empty">${I18n.t('lofter.search_no_result', '没有找到相关内容')}</div>`;
            return;
        }
        const ql = q.toLowerCase();
        let html = '';
        if (r.tags.length) {
            html += `<div class="lof-search-group-title">${I18n.t('lofter.search_group_tags', '标签')}</div>
                <div class="lof-search-tags">${r.tags.map(t =>
                    `<button class="lof-search-tag-chip" data-tag="${this._escapeHtml(t)}"># ${this._escapeHtml(t)}</button>`).join('')}</div>`;
        }
        if (r.articles.length) {
            html += `<div class="lof-search-group-title">${I18n.t('lofter.search_group_articles', '文章')}</div>` +
                r.articles.map(a => `
                <div class="lof-search-article" data-article-id="${this._escapeHtml(a.id)}">
                    <div class="lof-search-article-title">${this._escapeHtml(a.title || '')}</div>
                    <div class="lof-search-article-snippet">${this._escapeHtml(this._searchSnippet(a.content, ql))}</div>
                    <div class="lof-search-article-meta">${this._escapeHtml(a.authorName || '')}</div>
                </div>`).join('');
        }
        if (r.collections.length) {
            html += `<div class="lof-search-group-title">${I18n.t('lofter.search_group_collections', '合集')}</div>` +
                r.collections.map(c => `
                <div class="lof-search-collection" data-collection-id="${this._escapeHtml(c.id)}">
                    <div class="lof-search-collection-name">${this._escapeHtml(c.name || '')}</div>
                    <div class="lof-search-collection-meta">${this._escapeHtml(c.authorName || '')} · ${c.chapterCount || 0}${I18n.t('lofter.search_chapter_unit', ' 章')}</div>
                </div>`).join('');
        }
        box.innerHTML = html;
        box.querySelectorAll('.lof-search-tag-chip').forEach(el => { el.onclick = () => this.openTagDetail(el.dataset.tag); });
        box.querySelectorAll('.lof-search-article').forEach(el => { el.onclick = () => this.openArticleDetail(el.dataset.articleId); });
        box.querySelectorAll('.lof-search-collection').forEach(el => { el.onclick = () => this.openCollectionPage(el.dataset.collectionId); });
    },

    // ========== 编辑资料（v2.206.0·照 Weibo.openEditProfile 的 prompt 行编辑模式）==========
    // 写 AppState.data.userProfile（全局用户档案）。_myNickname()/renderMe 同源读取，保存即全面生效
    // （lofter.js「玩家昵称」注释预言的「编辑资料接线后自动生效」即此处）。不预填真名（隐私铁律）。
    openEditProfile() {
        if (!AppState.data.userProfile) AppState.data.userProfile = {};
        const up = AppState.data.userProfile;
        this._openSubScreen('lofEditProfileSubScreen', `
            <div class="lof-tag-bar">
                <button class="lof-sub-back" id="lofEditProfileBack">‹</button>
                <div class="lof-edit-title">${I18n.t('lofter.edit_profile_title', '编辑资料')}</div>
            </div>
            <div class="lof-edit-rows">
                <div class="lof-edit-row" data-field="nickname">
                    <span class="lof-edit-label">${I18n.t('lofter.edit_field_nickname', '昵称')}</span>
                    <span class="lof-edit-value">${this._escapeHtml(up.nickname || I18n.t('lofter.default_user_name', 'Perigee 用户'))}</span>
                    <span class="lof-edit-chevron">›</span>
                </div>
                <div class="lof-edit-row" data-field="bio">
                    <span class="lof-edit-label">${I18n.t('lofter.edit_field_bio', '简介')}</span>
                    <span class="lof-edit-value">${this._escapeHtml(up.bio || I18n.t('lofter.edit_bio_empty', '还没有简介'))}</span>
                    <span class="lof-edit-chevron">›</span>
                </div>
            </div>
        `);
        document.getElementById('lofEditProfileBack').onclick = () => this._closeSubScreen('lofEditProfileSubScreen');
        document.querySelectorAll('#lofEditProfileSubScreen .lof-edit-row').forEach(row => {
            row.onclick = () => {
                const field = row.dataset.field;
                if (field === 'nickname') {
                    const v = prompt(I18n.t('lofter.edit_prompt_nickname', '请输入昵称（留空恢复默认）'), up.nickname || '');
                    if (v === null) return;
                    up.nickname = v.trim();   // 空串 → _myNickname() 的 || 兜底自动回默认占位
                } else if (field === 'bio') {
                    const v = prompt(I18n.t('lofter.edit_prompt_bio', '请输入简介（可选）'), up.bio || '');
                    if (v === null) return;
                    up.bio = v.trim();
                }
                Utils.saveData();
                this._closeSubScreen('lofEditProfileSubScreen');
                this.openEditProfile();
                this.renderMe();   // 底层「我的」页即刻跟随（编辑子页在其上层，互不遮挡逻辑照 weibo）
            };
        });
    },

    // ========== 子页面切换（仿 Weibo._openSubScreen 同款模式、Phase 0b 启用）==========
    _openSubScreen(id, innerHtml) {
        const lofter = document.getElementById('lofter');
        if (!lofter) return null;
        const existed = document.getElementById(id);
        if (existed) existed.remove();
        const node = document.createElement('div');
        node.id = id;
        node.className = 'lof-sub-screen';
        node.innerHTML = innerHtml;
        lofter.appendChild(node);
        return node;
    },

    _closeSubScreen(id) {
        const n = document.getElementById(id);
        if (n) n.remove();
    }
};
