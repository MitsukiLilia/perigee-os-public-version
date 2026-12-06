// ========================================================
// ニコニコ動画 (Niconico) — 動画プラットフォームシミュレーター
// ========================================================

const Niconico = {
    // 情報アクセス制限ルール → 见 Utils.PROMPTS.infoAccessRule()

    currentTab: 'new',
    currentVideoId: null,
    currentChannelId: null,
    _danmakuTimer: null,
    _danmakuActive: false,

    // ===== 定数 =====
    // _GENRES_JA：日文原文（用于 AI prompt、保持原汁原味）
    _GENRES_JA: {
        utatte: '歌ってみた',
        mad: 'MAD',
        game: 'ゲーム実況',
        vtuber: 'VTuber切り抜き',
        odotte: '踊ってみた',
        vocaloid: 'VOCALOID',
        cooking: '料理',
        doujin_pv: '同人PV',
        anime: 'アニメ',
        music: '音楽',
        other: 'その他'
    },
    // _GENRES 通过 getter 包装，切语言时跟随 i18n（仅用于 UI 显示）
    get _GENRES() {
        return {
            utatte: I18n.t('nico.category_utatte', '歌ってみた'),
            mad: I18n.t('nico.category_mad', 'MAD'),
            game: I18n.t('nico.category_game', 'ゲーム実況'),
            vtuber: I18n.t('nico.category_vtuber', 'VTuber切り抜き'),
            odotte: I18n.t('nico.category_odotte', '踊ってみた'),
            vocaloid: I18n.t('nico.category_vocaloid', 'VOCALOID'),
            cooking: I18n.t('nico.category_cooking', '料理'),
            doujin_pv: I18n.t('nico.category_doujin_pv', '同人PV'),
            anime: I18n.t('nico.category_anime', 'アニメ'),
            music: I18n.t('nico.category_music', '音楽'),
            other: I18n.t('nico.category_other', 'その他')
        };
    },
    // 验证用的固定 key 列表（parser 用 — 不可改 key）
    _GENRE_KEYS: ['utatte', 'mad', 'game', 'vtuber', 'odotte', 'vocaloid', 'cooking', 'doujin_pv', 'anime', 'music', 'other'],
    _GENRE_EMOJIS: {
        utatte: '🎤', mad: '🎬', game: '🎮', vtuber: '📺',
        odotte: '💃', vocaloid: '🎵', cooking: '🍳', doujin_pv: '🎨',
        anime: '📡', music: '🎶', other: '📦'
    },
    _AVATAR_COLORS: [
        '#e8530e', '#d63384', '#6f42c1', '#0d6efd', '#198754',
        '#20c997', '#fd7e14', '#6610f2', '#0dcaf0', '#dc3545'
    ],
    _DANMAKU_COLORS: ['#fff', '#ff4444', '#44ff44', '#4444ff', '#ffff44', '#ff44ff', '#44ffff', '#ff8800', '#88ff00'],

    // ===== インライン SVG アイコン（emoji 廃止・currentColor で配色追従） =====
    _SVG: {
        // 再生（三角）
        play: '<svg viewBox="0 0 24 24" fill="currentColor" stroke="none"><path d="M8 5.5v13l11-6.5z"/></svg>',
        // コメント（吹き出し）
        comment: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.38 8.38 0 0 1-9 8.5 9.5 9.5 0 0 1-4-.9L3 21l1.9-5a8.5 8.5 0 0 1-.9-4 8.38 8.38 0 0 1 8.5-9 8.38 8.38 0 0 1 8.5 8.4z"/></svg>',
        // マイリスト（フォルダ）
        folder: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
        // 動画サムネ占位（フィルム + 再生三角）
        video: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M10 9.5v5l4-2.5z" fill="currentColor" stroke="none"/></svg>',
        // 排名标题（柱状图）
        chart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4v16h16"/><rect x="7" y="11" width="3" height="6"/><rect x="12" y="7" width="3" height="10"/><rect x="17" y="13" width="3" height="4"/></svg>',
        // 奖牌（リボン付きメダル）
        medal: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 3 6 9M15 3l3 6"/><circle cx="12" cy="15" r="6"/><path d="M12 12.5l1 2 2.2.3-1.6 1.5.4 2.2-2-1.1-2 1.1.4-2.2-1.6-1.5 2.2-.3z" fill="currentColor" stroke="none"/></svg>',
        // 排行（トロフィー）
        trophy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M7 6H4v1.5a3 3 0 0 0 3 3M17 6h3v1.5a3 3 0 0 1-3 3"/><path d="M9.5 16h5M10 20h4M12 14v6"/></svg>',
        // 频道（アンテナ/放送）
        antenna: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 21l7-9 7 9"/><path d="M12 12V6"/><path d="M7.5 7.5a6 6 0 0 1 0-3M16.5 7.5a6 6 0 0 0 0-3M5 9a9 9 0 0 1 0-6M19 9a9 9 0 0 0 0-6"/></svg>',
        // 動画生成（フィルム）
        film: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M3 15h18M8 4v16M16 4v16"/></svg>',
        // 音频/ドラマ（マイク）
        mic: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3M8 21h8"/></svg>',
        // 削除（ゴミ箱）
        trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M6 7l1 13a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-13M10 11v6M14 11v6"/></svg>',
        // 空状态：テレビ（新着なし）
        tv: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 3l4 4 4-4"/><path d="M11 11.5v5l4-2.5z" fill="currentColor" stroke="none"/></svg>',
        // PV投稿メニュー（カチンコ）
        clapper: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="9" width="18" height="12" rx="2"/><path d="M3 9l1.5-4.5L19 3l1 4z"/><path d="M7 4.5 9 9M12.5 4l2 4.5"/></svg>',
        // 追加（+）
        plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M5 12h14"/></svg>',
        // 削除/閉じる（×）
        close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18M6 6l12 12"/></svg>',
        // 選択済み（チェック）
        check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12l5 5L20 6"/></svg>',
        // AIおまかせ（きらめき）
        sparkle: '<svg viewBox="0 0 24 24" fill="currentColor" stroke="none"><path d="M12 2l1.8 5.2L19 9l-5.2 1.8L12 16l-1.8-5.2L5 9l5.2-1.8z"/><path d="M19 14l.9 2.1L22 17l-2.1.9L19 20l-.9-2.1L16 17l2.1-.9z"/></svg>',
        // 停止（試聴トグルの「再生中」状態・四角）
        stop: '<svg viewBox="0 0 24 24" fill="currentColor" stroke="none"><rect x="6" y="6" width="12" height="12" rx="1.5"/></svg>',
        // アルバムから選択（山+太陽の写真アイコン、v2.244）
        image: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg>'
    },
    // 排名前三的奖牌色（金/银/铜 — 语义色、非渐变，按 SVG 规范允许的例外）
    _MEDAL_COLORS: ['#ffd700', '#c0c0c0', '#cd7f32'],

    // 标题 hash → 稳定 HSL 颜色（无渐变铁律、参考 pixiv-novel._hashColor）
    _hashColor(s) {
        let h = 0;
        const str = s || '';
        for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) | 0;
        const hue = Math.abs(h) % 360;
        return `hsl(${hue}, 32%, 42%)`;
    },

    // 動画サムネ占位 HTML（hash 色背景 + 中性 video SVG、emoji 廃止）
    // videoBlobId 持ちのリアルPV動画は thumb: blob を非同期で重ねる（_loadVideoThumbs 参照）、無ければ hash色+SVGのまま
    _thumbPlaceholder(v, cls) {
        const bg = this._hashColor((v && v.title) || '');
        const thumbImg = (v && v.videoBlobId) ? `<img src="" data-nico-thumb-id="${this._escHtml(v.videoBlobId)}" class="nico-thumb-img" alt="">` : '';
        return `<div class="${cls}" style="background:${bg}"><span class="nico-thumb-icon">${this._SVG.video}</span>${thumbImg}</div>`;
    },

    // リアルPV動画のサムネを非同期で埋める（Task 8）：data-nico-thumb-id 持ちの <img> を container 内から拾って getUrl
    // thumb blob が無い（抽帧失敗 or 通常のAI生成動画）場合は何もしない → hash色+SVGのまま自然にフォールバック
    async _loadVideoThumbs(container) {
        if (!container || typeof VideoGen === 'undefined') return;
        const imgs = container.querySelectorAll('img[data-nico-thumb-id]');
        for (const img of imgs) {
            const blobId = img.dataset.nicoThumbId;
            if (!blobId) continue;
            try {
                const url = await VideoGen.getUrl('thumb:' + blobId);
                if (url) img.src = url;
            } catch (e) { /* 読み込み失敗は無視、hash色のまま */ }
        }
    },

    // ===== データ初期化 =====
    _ensureData() {
        const d = AppState.data;
        if (!d.niconicoData) d.niconicoData = {};
        const n = d.niconicoData;
        if (!n.videos) n.videos = [];
        if (!n.channels) n.channels = [];
        if (!n.comments) n.comments = {};
        if (!n.mylist) n.mylist = [];
        if (!n.followedChannels) n.followedChannels = [];
        if (!n.rankings) n.rankings = [];
        if (!n.settings) n.settings = { userName: 'ユーザー' };
        return n;
    },

    // ===== 初期化 =====
    init() {
        this._ensureData();
        this.switchTab(this.currentTab, true);
    },

    // ===== タブ切替 =====
    switchTab(tab, rerender = true) {
        this.currentTab = tab;
        ['new', 'ranking', 'mylist', 'channel'].forEach(t => {
            const btn = document.getElementById(`nicoTab${t.charAt(0).toUpperCase() + t.slice(1)}`);
            if (btn) btn.classList.toggle('active', t === tab);
        });
        if (rerender) this._renderCurrentTab();
    },

    _renderCurrentTab() {
        const container = document.getElementById('niconicoContent');
        if (!container) return;
        switch (this.currentTab) {
            case 'new': this.renderNewVideos(container); break;
            case 'ranking': this.renderRankings(container); break;
            case 'mylist': this.renderMylist(container); break;
            case 'channel': this.renderChannels(container); break;
        }
    },

    // ===== 新着動画タブ =====
    renderNewVideos(container) {
        const n = this._ensureData();
        // 投稿日時の新しい順（同時刻は後から入った方が上）。生成分の投稿日時は少しずつずらしてあるので、配列順とは限らない
        const videos = (n.videos || []).map((v, i) => [v, i])
            .sort((a, b) => ((b[0].uploadedAt || 0) - (a[0].uploadedAt || 0)) || (b[1] - a[1]))
            .map(x => x[0]);
        // PV投稿の生成中タスクを占位卡として最前に挿入（Task 8）
        const genTasks = (typeof VideoGen !== 'undefined' ? VideoGen.tasks() : []).slice().reverse();
        const genCardsHtml = genTasks.map(t => this._renderGenCard(t)).join('');

        if (videos.length === 0 && genTasks.length === 0) {
            container.innerHTML = `
                <div class="nico-empty">
                    <div class="empty-state-icon">${this._SVG.tv}</div>
                    <div class="empty-state-text">${I18n.t('nico.empty_no_videos', 'まだ動画がありません')}</div>
                    <div class="empty-state-hint">${I18n.t('nico.empty_hint', '右上の「+」から動画を生成できます')}</div>
                </div>`;
            return;
        }

        container.innerHTML = `
            <div class="nico-video-grid">
                ${genCardsHtml}
                ${videos.map(v => this._renderVideoCard(v)).join('')}
            </div>`;
        this._loadVideoThumbs(container);
    },

    _renderVideoCard(v) {
        const channel = this._getChannel(v.channelId);
        const inMylist = (this._ensureData().mylist || []).includes(v.id);
        const thumbImg = v.videoBlobId ? `<img src="" data-nico-thumb-id="${this._escHtml(v.videoBlobId)}" class="nico-thumb-img" alt="">` : '';
        return `
        <div class="nico-video-card" onclick="Niconico.openVideo('${v.id}')">
            <div class="nico-thumbnail" style="background:${this._hashColor(v.title || '')}">
                <span class="nico-thumb-icon">${this._SVG.video}</span>
                ${thumbImg}
                <span class="nico-duration">${this._escHtml(v.duration || '0:00')}</span>
                ${inMylist ? `<span class="nico-mylist-badge">${I18n.t('nico.mylist_badge', 'マイリスト')}</span>` : ''}
            </div>
            <div class="nico-video-info">
                <div class="nico-video-title">${this._escHtml(v.title)}</div>
                <div class="nico-video-uploader">${this._escHtml(v.uploaderName || (channel ? channel.name : ''))}</div>
                <div class="nico-video-stats">
                    <span class="nico-stat"><span class="nico-stat-icon">${this._SVG.play}</span>${this._fmtNum(v.views || 0)}</span>
                    <span class="nico-stat"><span class="nico-stat-icon">${this._SVG.comment}</span>${this._fmtNum(v.commentCount || 0)}</span>
                    <span>${this._timeAgo(v.uploadedAt)}</span>
                </div>
            </div>
        </div>`;
    },

    // ===== ランキングタブ =====
    renderRankings(container) {
        const n = this._ensureData();
        const rankings = n.rankings || [];

        if (rankings.length === 0) {
            container.innerHTML = `
                <div class="nico-empty">
                    <div class="empty-state-icon">${this._SVG.trophy}</div>
                    <div class="empty-state-text">${I18n.t('nico.empty_no_ranking', 'ランキングがありません')}</div>
                    <div class="empty-state-hint">${I18n.t('nico.empty_ranking_hint', '「+」からランキングを生成できます')}</div>
                </div>`;
            return;
        }

        const latest = rankings[rankings.length - 1];
        const periodText = latest.period || I18n.t('nico.ranking_period_default', '週間');
        const rankingTitle = I18n.t('nico.ranking_period_format', { period: periodText });

        container.innerHTML = `
            <div class="nico-ranking-header">
                <div class="nico-ranking-title"><span class="nico-ranking-title-icon">${this._SVG.chart}</span>${this._escHtml(rankingTitle)}</div>
            </div>
            <div class="nico-ranking-list">
                ${(latest.items || []).map((item, i) => {
                    const video = (n.videos || []).find(v => v.id === item.videoId);
                    if (!video) return '';
                    const rank = i < 3
                        ? `<span class="nico-rank-medal" style="color:${this._MEDAL_COLORS[i]}">${this._SVG.medal}</span>`
                        : `<span class="nico-rank-num">${i + 1}</span>`;
                    return `
                    <div class="nico-ranking-item" onclick="Niconico.openVideo('${video.id}')">
                        <div class="nico-rank">${rank}</div>
                        ${this._thumbPlaceholder(video, 'nico-ranking-thumb')}
                        <div class="nico-ranking-info">
                            <div class="nico-ranking-item-title">${this._escHtml(video.title)}</div>
                            <div class="nico-ranking-item-uploader">${this._escHtml(video.uploaderName || '')}</div>
                            <div class="nico-ranking-item-stats"><span class="nico-stat"><span class="nico-stat-icon">${this._SVG.play}</span>${this._fmtNum(video.views || 0)}</span><span class="nico-stat"><span class="nico-stat-icon">${this._SVG.comment}</span>${this._fmtNum(video.commentCount || 0)}</span><span class="nico-stat"><span class="nico-stat-icon">${this._SVG.folder}</span>${this._fmtNum(video.mylists || 0)}</span></div>
                        </div>
                    </div>`;
                }).join('')}
            </div>`;
        this._loadVideoThumbs(container);
    },

    // ===== マイリストタブ =====
    renderMylist(container) {
        const n = this._ensureData();
        const mylistIds = n.mylist || [];

        if (mylistIds.length === 0) {
            container.innerHTML = `
                <div class="nico-empty">
                    <div class="empty-state-icon">${this._SVG.folder}</div>
                    <div class="empty-state-text">${I18n.t('nico.mylist_empty', 'マイリストは空です')}</div>
                    <div class="empty-state-hint">${I18n.t('nico.mylist_hint', '動画詳細から「マイリスト追加」できます')}</div>
                </div>`;
            return;
        }

        const videos = mylistIds.map(id => (n.videos || []).find(v => v.id === id)).filter(Boolean).reverse();

        container.innerHTML = `
            <div class="nico-mylist-header">
                <span>${I18n.t('nico.mylist_count_format', { n: videos.length })}</span>
            </div>
            <div class="nico-video-list">
                ${videos.map(v => `
                    <div class="nico-video-list-item" onclick="Niconico.openVideo('${v.id}')">
                        ${this._thumbPlaceholder(v, 'nico-list-thumb')}
                        <div class="nico-list-info">
                            <div class="nico-list-title">${this._escHtml(v.title)}</div>
                            <div class="nico-list-meta">${this._escHtml(v.uploaderName || '')} · ▶ ${this._fmtNum(v.views || 0)} · ${this._escHtml(v.duration || '0:00')}</div>
                        </div>
                    </div>`).join('')}
            </div>`;
        this._loadVideoThumbs(container);
    },

    // ===== チャンネルタブ =====
    renderChannels(container) {
        const n = this._ensureData();
        const channels = (n.channels || []).slice().reverse();

        if (channels.length === 0) {
            container.innerHTML = `
                <div class="nico-empty">
                    <div class="empty-state-icon">${this._SVG.antenna}</div>
                    <div class="empty-state-text">${I18n.t('nico.empty_no_channels', 'チャンネルがありません')}</div>
                    <div class="empty-state-hint">${I18n.t('nico.empty_channels_hint', '「+」からチャンネルを生成できます')}</div>
                </div>`;
            return;
        }

        container.innerHTML = channels.map(ch => {
            const isFollowed = (n.followedChannels || []).includes(ch.id);
            const videoCount = (n.videos || []).filter(v => v.channelId === ch.id).length;
            return `
            <div class="nico-channel-card" onclick="Niconico.openChannel('${ch.id}')">
                <div class="nico-channel-avatar" style="background:${this._safeColor(ch.avatarColor)}">${this._escHtml(ch.avatarEmoji || ch.name.charAt(0))}</div>
                <div class="nico-channel-info">
                    <div class="nico-channel-name">${isFollowed ? '★ ' : ''}${this._escHtml(ch.name)}${ch.official ? `<span class="nico-channel-badge-official">${I18n.t('nico.channel_official_badge', '公式')}</span>` : ''}</div>
                    <div class="nico-channel-meta">${I18n.t('nico.subscribers_short', { n: this._fmtNum(ch.subscriberCount || 0), videos: videoCount })}</div>
                    <div class="nico-channel-desc">${this._escHtml((ch.description || '').substring(0, 60))}</div>
                </div>
            </div>`;
        }).join('');
    },

    // ===== オーディオドラマ投稿（Magazine から） =====
    // payload: { article, segments: [{speaker, text, audioId, voiceId, npcName, kind, skipped?}] }
    async publishAudioDrama(payload) {
        const n = this._ensureData();
        const { article, segments } = payload;
        const playableSegments = segments.filter(s => s.audioId);

        // article.npcIds の最初の NPC をチャンネル候補に（声優インタビューの場合）
        const npcs = AppState.data.broadcast.officialNpcs || [];
        const firstNpcId = (article.npcIds || [])[0];
        const firstNpc = firstNpcId ? npcs.find(n => n.id === firstNpcId) : null;
        const uploaderName = firstNpc ? (firstNpc.name || firstNpc.role) : '雑誌編集部';

        // 时长粗算（每段平均按 4 秒，足够当占位）
        const totalSec = playableSegments.length * 4;
        const min = Math.floor(totalSec / 60);
        const sec = totalSec % 60;
        const duration = `${min}:${sec.toString().padStart(2, '0')}`;

        const articleType = article.type === 'charatalk' ? 'キャラ対談' : '声優座談会';
        const videoObj = {
            id: Utils.generateId(),
            type: 'audio-drama',
            title: `${article.title || article.theme} (${articleType})`,
            description: `『${AppState.data.magazineData?.magazineName || 'Animage'}』掲載 ${articleType} の音声ドラマ版`,
            uploaderName,
            channelId: null,
            genre: 'doujin_pv',
            tags: ['オーディオドラマ', articleType, ...(article.theme ? [article.theme] : [])],
            emoji: '🎙️',
            duration,
            views: 0,
            commentCount: 0,
            mylists: 0,
            uploadedAt: Date.now(),
            audioSegments: segments.map(s => ({
                speaker: s.speaker === '__interviewer__' ? 'インタビュアー' : s.speaker,
                text: s.text,
                kind: s.kind || 'dialogue',
                audioId: s.audioId || null,
                npcId: s.npcId || null,
                npcName: s.npcName || null
            })),
            sourceArticleId: article.id
        };
        n.videos.push(videoObj);
        Utils.saveData();

        // イベント発射
        if (typeof Utils !== 'undefined' && Utils.emitEvent) {
            Utils.emitEvent('nico_video_published', 'niconico', { title: videoObj.title, summary: 'オーディオドラマ' });
        }
        return videoObj.id;
    },

    // 删除视频时清掉关联音频
    async _cleanupAudioDramaAudio(video) {
        if (video?.type !== 'audio-drama' || !video.audioSegments) return;
        const audioIds = video.audioSegments.map(s => s.audioId).filter(Boolean);
        if (typeof TTSEngine !== 'undefined' && TTSEngine.removeAudios) {
            await TTSEngine.removeAudios(audioIds);
        }
    },

    // ===== 動画詳細ページ =====
    openVideo(id) {
        this.currentVideoId = id;
        this._stopDanmaku();
        this._stopAudioDrama();
        this._stopRealPlayer();
        Navigation.goTo('niconico-detail');
    },

    renderVideoDetail() {
        const n = this._ensureData();
        const v = (n.videos || []).find(x => x.id === this.currentVideoId);
        if (!v) { Navigation.goTo('niconico'); return; }

        // 真プレイヤーの再生位置を退避（Task 8）：addComment/toggleMylist等はこの関数を丸ごと呼び直す既存の刷新習慣で、
        // 何もしないと再生中の真動画が毎回 0:00 に巻き戻ってしまう。同じ動画への再描画に限り currentTime/再生状態を持ち越す
        const prevPlayer = document.getElementById('nicoRealPlayer');
        this._pendingPlayerState = prevPlayer ? { time: prevPlayer.currentTime || 0, playing: !prevPlayer.paused && !prevPlayer.ended } : null;

        const titleEl = document.getElementById('nicoDetailTitle');
        if (titleEl) titleEl.textContent = v.title || I18n.t('nico.detail_title_default', '動画');

        const content = document.getElementById('nicoDetailContent');
        if (!content) return;

        // オーディオドラマ専用 detail
        if (v.type === 'audio-drama') {
            return this._renderAudioDramaDetail(content, v, n);
        }

        const comments = (n.comments[v.id] || []);
        const inMylist = (n.mylist || []).includes(v.id);
        const channel = this._getChannel(v.channelId);
        const tags = (v.tags || []);

        // 関連動画（同ジャンル、最大5件）
        const related = (n.videos || [])
            .filter(rv => rv.id !== v.id && rv.genre === v.genre)
            .slice(0, 5);

        content.innerHTML = `
        ${this._renderPlayerArea(v)}

        <div class="nico-detail-info">
            <h2 class="nico-detail-title">${this._escHtml(v.title)}</h2>
            ${v.titleTl ? `<details class="tw-tl-block"><summary class="tw-tl-btn">${I18n.t('melon.tl_label', '訳')}</summary><div class="tw-tl-content">${this._escHtml(v.titleTl)}</div></details>` : ''}
            <div class="nico-detail-stats">
                <span class="nico-stat"><span class="nico-stat-icon">${this._SVG.play}</span>${I18n.t('nico.view_format', { n: this._fmtNum(v.views || 0) })}</span>
                <span class="nico-stat"><span class="nico-stat-icon">${this._SVG.comment}</span>${I18n.t('nico.comment_count_format', { n: this._fmtNum(v.commentCount || 0) })}</span>
                <span class="nico-stat"><span class="nico-stat-icon">${this._SVG.folder}</span>${I18n.t('nico.mylist_count_short', { n: this._fmtNum(v.mylists || 0) })}</span>
                <span>${this._timeAgo(v.uploadedAt)}</span>
            </div>

            ${channel ? `
            <div class="nico-detail-uploader" onclick="Niconico.openChannel('${channel.id}')">
                <div class="nico-channel-avatar-sm" style="background:${this._safeColor(channel.avatarColor)}">${this._escHtml(channel.avatarEmoji || channel.name.charAt(0))}</div>
                <span>${this._escHtml(channel.name)}</span>
            </div>` : `
            <div class="nico-detail-uploader">
                <span>${this._escHtml(v.uploaderName || I18n.t('nico.uploader_unknown', '投稿者不明'))}</span>
            </div>`}

            ${tags.length > 0 ? `
            <div class="nico-detail-tags">
                ${tags.map(t => `<span class="nico-tag">${this._escHtml(t)}</span>`).join('')}
            </div>` : ''}

            ${v.description ? `
            <div class="nico-detail-desc">${this._escHtml(v.description).replace(/\n/g, '<br>')}
            ${v.descTl ? `<details class="tw-tl-block" style="margin-top:6px;"><summary class="tw-tl-btn">${I18n.t('melon.tl_label', '訳')}</summary><div class="tw-tl-content">${this._escHtml(v.descTl)}</div></details>` : ''}
            </div>` : ''}

            <div class="nico-detail-actions">
                <button class="glass-btn nico-action-btn ${inMylist ? 'active' : ''}" onclick="Niconico.toggleMylist('${v.id}')">
                    ${inMylist ? I18n.t('nico.btn_mylist_added', '★ マイリスト済') : I18n.t('nico.btn_mylist_add', '☆ マイリスト追加')}
                </button>
                <button class="glass-btn nico-action-btn" onclick="Niconico._generateMoreComments('${v.id}')">
                    <span class="nico-btn-icon">${this._SVG.comment}</span>${I18n.t('nico.btn_gen_comments', 'コメント生成')}
                </button>
                <button class="glass-btn nico-action-btn" onclick="Niconico.shareToLine('${v.id}')" style="background:#06c755;color:#fff;">
                    ${I18n.t('nico.btn_share_line', 'LINEで共有')}
                </button>
                ${(v.lyricCues && v.lyricCues.length && this._pvLyricToggleBtnHtml) ? this._pvLyricToggleBtnHtml() : ''}
                ${(v.videoBlobId && this._pvSaveBtnHtml) ? this._pvSaveBtnHtml(v.id) : ''}
                ${v.videoBlobId ? `
                <button class="glass-btn nico-action-btn danger-text" onclick="Niconico.deleteVideo('${v.id}')">
                    <span class="nico-btn-icon">${this._SVG.trash}</span>${I18n.t('nico.pv_btn_delete_video', '削除')}
                </button>` : ''}
            </div>
        </div>

        <div class="nico-comment-section">
            <h3 class="nico-section-title">${I18n.t('nico.section_comments', { n: comments.length })}</h3>
            <div class="nico-comment-input-area">
                <input type="text" class="nico-comment-input" id="nicoCommentInput" placeholder="${I18n.t('nico.comment_placeholder', 'コメントを入力...')}" maxlength="100">
                <button class="glass-btn nico-comment-send" onclick="Niconico.addComment('${v.id}')">${I18n.t('nico.btn_send', '送信')}</button>
            </div>
            <div class="nico-comment-list" id="nicoCommentList">
                ${comments.length > 0 ? comments.slice().reverse().map(c => `
                    <div class="nico-comment-item">
                        <div class="nico-comment-author">${this._escHtml(c.authorName || I18n.t('nico.anonymous', '匿名'))}</div>
                        <div class="nico-comment-text" ${c.color ? `style="color:${c.color}"` : ''}>${this._escHtml(c.text)}</div>
                        <div class="nico-comment-time">${c.timestamp || ''}</div>
                    </div>`).join('') : `<div class="nico-comment-empty">${I18n.t('nico.no_comments', 'まだコメントがありません')}</div>`}
            </div>
        </div>

        ${related.length > 0 ? `
        <div class="nico-related-section">
            <h3 class="nico-section-title">${I18n.t('nico.section_related', '関連動画')}</h3>
            <div class="nico-video-list">
                ${related.map(rv => `
                    <div class="nico-video-list-item" onclick="Niconico.openVideo('${rv.id}')">
                        ${this._thumbPlaceholder(rv, 'nico-list-thumb')}
                        <div class="nico-list-info">
                            <div class="nico-list-title">${this._escHtml(rv.title)}</div>
                            <div class="nico-list-meta">${this._escHtml(rv.uploaderName || '')} · ▶ ${this._fmtNum(rv.views || 0)}</div>
                        </div>
                    </div>`).join('')}
            </div>
        </div>` : ''}`;

        // コメント入力でEnterキーで送信
        const input = document.getElementById('nicoCommentInput');
        if (input) {
            input.onkeyup = (e) => {
                if (e.key === 'Enter') this.addComment(v.id);
            };
        }

        if (v.videoBlobId) this._loadRealPlayer(v);   // Task 8：真動画の src を非同期で埋める
        this._loadVideoThumbs(content);                // 関連動画欄のサムネ
    },

    // ===== チャンネルページ =====
    openChannel(id) {
        this.currentChannelId = id;
        this._stopDanmaku();
        Navigation.goTo('niconico-channel');
    },

    renderChannelPage() {
        const n = this._ensureData();
        const ch = (n.channels || []).find(x => x.id === this.currentChannelId);
        if (!ch) { Navigation.goTo('niconico'); return; }

        const titleEl = document.getElementById('nicoChannelTitle');
        if (titleEl) titleEl.textContent = ch.name;

        const content = document.getElementById('nicoChannelContent');
        if (!content) return;

        const videos = (n.videos || []).filter(v => v.channelId === ch.id).reverse();
        const isFollowed = (n.followedChannels || []).includes(ch.id);

        content.innerHTML = `
        <div class="nico-channel-header">
            <div class="nico-channel-avatar-lg" style="background:${this._safeColor(ch.avatarColor)}">${this._escHtml(ch.avatarEmoji || ch.name.charAt(0))}</div>
            <div class="nico-channel-header-info">
                <h2 class="nico-channel-header-name">${this._escHtml(ch.name)}</h2>
                <div class="nico-channel-header-stats">${I18n.t('nico.subscribers_format', { n: this._fmtNum(ch.subscriberCount || 0), videos: videos.length })}</div>
                <button class="glass-btn nico-follow-btn ${isFollowed ? 'following' : ''}" onclick="event.stopPropagation();Niconico.toggleFollowChannel('${ch.id}')">
                    ${isFollowed ? I18n.t('nico.btn_follow_following', '★ フォロー中') : I18n.t('nico.btn_follow', '☆ フォローする')}
                </button>
            </div>
        </div>
        ${ch.description ? `<div class="nico-channel-desc">${this._escHtml(ch.description).replace(/\n/g, '<br>')}</div>` : ''}
        <h3 class="nico-section-title" style="margin-top:16px;">${I18n.t('nico.posted_videos', { n: videos.length })}</h3>
        ${videos.length > 0
            ? `<div class="nico-video-grid">${videos.map(v => this._renderVideoCard(v)).join('')}</div>`
            : `<div class="nico-empty"><div class="empty-state-text">${I18n.t('nico.empty_no_videos', 'まだ動画がありません')}</div></div>`}`;
        this._loadVideoThumbs(content);
    },

    // ===== 生成メニュー =====
    showGenerateMenu() {
        const n = this._ensureData();
        const hasChannels = n.channels.length > 0;
        const hasVideos = n.videos.length > 0;

        const html = `
        <div class="nico-modal-overlay" id="nicoGenerateModal" onclick="if(event.target===this)Niconico.closeGenerateModal()">
            <div class="nico-modal">
                <div class="nico-modal-title">${I18n.t('nico.menu_title', '生成メニュー')}</div>
                <div class="nico-modal-buttons">
                    <button class="glass-btn nico-gen-btn" onclick="Niconico._pvMenuEntry()">
                        <span class="nico-gen-icon">${this._SVG.clapper}</span> ${I18n.t('nico.pv_menu_label', 'PV投稿（動画生成）')}
                        <small>${I18n.t('nico.pv_menu_desc', 'Seedanceで動画を生成して投稿')}</small>
                    </button>
                    <button class="glass-btn nico-gen-btn" onclick="Niconico._doGenerate('channels')">
                        <span class="nico-gen-icon">${this._SVG.antenna}</span> ${I18n.t('nico.menu_channel', 'チャンネル生成')}
                        <small>${I18n.t('nico.menu_channel_desc', '投稿者チャンネルを自動生成')}</small>
                    </button>
                    <button class="glass-btn nico-gen-btn" onclick="Niconico._doGenerate('videos')">
                        <span class="nico-gen-icon">${this._SVG.film}</span> ${I18n.t('nico.menu_video', '動画生成')}
                        <small>${I18n.t('nico.menu_video_desc', 'ニコニコ動画を自動生成')}</small>
                    </button>
                    <button class="glass-btn nico-gen-btn" onclick="Niconico._doGenerate('rankings')" ${!hasVideos ? `disabled title="${I18n.t('nico.menu_ranking_disabled_hint', '先に動画を生成してください')}"` : ''}>
                        <span class="nico-gen-icon">${this._SVG.trophy}</span> ${I18n.t('nico.menu_ranking', 'ランキング生成')}
                        <small>${I18n.t('nico.menu_ranking_desc', '週間再生数ランキング')}</small>
                    </button>
                </div>
                <button class="glass-btn nico-modal-close" onclick="Niconico.closeGenerateModal()">${I18n.t('nico.menu_close', '閉じる')}</button>
            </div>
        </div>`;
        document.body.insertAdjacentHTML('beforeend', html);
    },

    closeGenerateModal() {
        document.getElementById('nicoGenerateModal')?.remove();
    },

    async _doGenerate(type) {
        this.closeGenerateModal();
        // 连点防呆：同一时间只跑一个生成（视频/频道各算一次请求，重复点会重复落库、动向也发两次）
        await Utils.withLock('nico_generate', async () => {
            try {
                switch (type) {
                    case 'channels': await this._generateChannels(); break;
                    case 'videos': await this._generateVideos(); break;
                    case 'rankings': await this._generateRankings(); break;
                }
            } catch (e) {
                console.error('[Niconico] Generation error:', e);
                Utils.showToast(I18n.t('t.nico_gen_error', '⚠️ 生成エラー: ') + e.message, 4000);
            }
        }, () => Utils.showToast(I18n.t('t.nico_busy', '生成中です…')));
    },

    // 世界観：掲示板向けの規則・NPC への議論指示を含まない中立口径（WorldContext.get の opts.audience。雑誌・Melonbooks と同じもの）
    _worldContext() {
        if (typeof Forum !== 'undefined' && Forum.getWorldContext) return Forum.getWorldContext({ audience: 'magazine' });
        return AppState.data.broadcast.worldSetting || '';
    },

    // アバター背景色：#RGB / #RRGGBB だけ通す。AI 出力をそのまま style 属性に入れない（旧データの不正値も描画時にここで落とす）
    _safeColor(c) {
        return /^#[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$/.test(String(c || '').trim()) ? String(c).trim() : '#e8530e';
    },

    // UPLOADER 行 → 登録済みチャンネル。【】や末尾の（emoji）・(〜) を書き写してきても名前だけで照合する
    _matchChannel(rawUploader) {
        const channels = this._ensureData().channels || [];
        const raw = String(rawUploader || '').trim();
        if (!raw) return null;
        const exact = channels.find(c => c.name === raw);
        if (exact) return exact;
        const bare = raw.replace(/^【([\s\S]*)】$/, '$1').replace(/\s*[（(][^（()）]*[）)]\s*$/, '').trim();
        return channels.find(c => c.name === bare) || null;
    },

    _VIDEO_KEYS: ['TITLE', 'UPLOADER', 'GENRE', 'EMOJI', 'TAGS', 'DESCRIPTION', 'VIEWS', 'COMMENTS_COUNT', 'MYLISTS', 'DURATION',
        'DANMAKU_1', 'DANMAKU_2', 'DANMAKU_3', 'DANMAKU_4', 'DANMAKU_5', 'COMMENT_1', 'COMMENT_2', 'COMMENT_3', 'TITLE_TL', 'DESC_TL'],
    _CHANNEL_KEYS: ['NAME', 'EMOJI', 'COLOR', 'DESCRIPTION', 'SUBSCRIBERS'],

    // ===== AI生成: 動画 =====
    async _generateVideos() {
        Utils.showToast(I18n.t('t.nico_generating_videos', '⏳ 動画生成中...'));
        const n = this._ensureData();
        const worldContext = this._worldContext();
        // 投稿者がどんな人かが分かるように、名前だけでなく公式かどうか・規模・紹介文も渡す
        const channelList = (n.channels || []).map(c => {
            const desc = String(c.description || '').replace(/\s+/g, ' ').slice(0, 70);
            return `- 【${c.name}】${c.official ? '公式チャンネル' : '個人の投稿者'}・登録者${this._fmtNum(c.subscriberCount || 0)}${desc ? `：${desc}` : ''}`;
        }).join('\n');
        const existingTitles = (n.videos || []).slice(-40).map(v => v.title).join('、');  // 只取最近40条去重、防 prompt 无上限膨胀
        const genreList = this._GENRE_KEYS.map(k => `${k}=${this._GENRES_JA[k]}`).join('、');

        const systemPrompt = `あなたはニコニコ動画のコンテンツをシミュレートするAIです。
以下の作品世界に基づいて、リアルなニコニコ動画の投稿情報を生成してください。

## 作品世界の情報
${worldContext || '（世界観未設定 — キャラクター名・CP・ストーリーイベントなど具体的な作品情報を捏造しないこと。一般的なアニメ関連コンテンツとして生成すること）'}
${Utils.PROMPTS.infoAccessRule()}
${typeof Utils !== 'undefined' && Utils.getEventContextPrompt ? Utils.getEventContextPrompt(3, { excludeSource: 'niconico' }) : ''}

## 登録済みチャンネル
${channelList || '（なし — 投稿者名を自由に設定してよい）'}

## 既存動画タイトル（重複禁止）
${existingTitles || '（なし）'}

## 出力形式（厳守）
以下のフォーマットのみを出力すること。各動画を ---VIDEO--- で区切る。

---VIDEO---
TITLE: 動画タイトル
UPLOADER: 投稿者名（登録済みチャンネルから選ぶ場合は【】の中の名前だけをそのまま書く）
GENRE: utatte|mad|game|vtuber|odotte|vocaloid|cooking|doujin_pv|anime|music|other のどれか1つ（${genreList}）
EMOJI: 動画を象徴する絵文字1つ
TAGS: タグを半角カンマ区切りで3〜6個
DESCRIPTION: 動画説明文
VIEWS: 再生数（カンマなしの半角整数）
COMMENTS_COUNT: コメント数（カンマなしの半角整数）
MYLISTS: マイリスト数（カンマなしの半角整数）
DURATION: M:SS形式
DANMAKU_1: 弾幕コメント1
DANMAKU_2: 弾幕コメント2
DANMAKU_3: 弾幕コメント3
DANMAKU_4: 弾幕コメント4
DANMAKU_5: 弾幕コメント5
COMMENT_1: 通常コメント1（視聴者名:コメント内容）
COMMENT_2: 通常コメント2（視聴者名:コメント内容）
COMMENT_3: 通常コメント3（視聴者名:コメント内容）
TITLE_TL: TITLEの中国語（簡体字）翻訳
DESC_TL: DESCRIPTIONの中国語（簡体字）翻訳

## ルール
- 3〜5本の動画を生成すること
- ジャンルは一つに偏らせず、ニコニコ動画にある様々なジャンルを混ぜること
- タイトルの付け方、説明文の長さと書き方は、投稿者とジャンルごとに変えること
- 弾幕コメントは、その動画を見ながら画面に流す短い反応。その動画の内容に対する反応にすること
- 通常コメントは、感想・ツッコミ・補足など、弾幕より少し長い文章。視聴者名は投稿者とは別の、視聴者のハンドルネーム
- 再生数・コメント数・マイリスト数は、ジャンルと投稿者の規模に見合った、動画ごとにばらつきのある数字にすること（再生数は100〜500000の範囲）
- 作品世界のキャラ名・設定は、その動画の内容に関係する範囲で反映すること
- 公式チャンネルには公式が配信・告知する動画（PV・予告・本編の切り抜きなど）だけを割り当て、ファンの二次創作や実況などは個人の投稿者の動画にすること
- 既存動画タイトルと重複しないこと
- 🚫 設定にないストーリーを捏造するな`;

        const messages = [{ role: 'user', content: 'ニコニコ動画のコンテンツを生成してください。' }];
        const response = await Utils.callChatAPI(messages, systemPrompt);

        const videos = this._parseVideos(response || '');
        if (videos.length === 0) {
            throw new Error('動画が生成されませんでした');
        }

        const now = Date.now();
        videos.forEach(v => {
            const channel = this._matchChannel(v.uploaderName);
            const videoId = Utils.generateId();
            const views = Utils.parseCount(v.views);
            const commentCount = Utils.parseCount(v.commentCount);
            const mylists = Utils.parseCount(v.mylists);
            const videoObj = {
                id: videoId,
                title: v.title || 'untitled',
                titleTl: v.titleTl || null,
                description: v.description || '',
                descTl: v.descTl || null,
                uploaderName: channel ? channel.name : (v.uploaderName || '名無し投稿者'),
                channelId: channel ? channel.id : null,
                genre: v.genre || 'other',
                tags: v.tags || [],
                emoji: v.emoji || '🎬',
                duration: v.duration || '3:00',
                views: views > 0 ? views : Math.floor(Math.random() * 50000),
                commentCount: commentCount > 0 ? commentCount : 0,
                mylists: mylists > 0 ? mylists : 0,
                // 新着は新しい順に並ぶので、今回の分は最近 1 日以内に散らす（旧：7 日以内 → 一番上に「6日前」が出ていた）
                uploadedAt: now - Math.floor(Math.random() * 86400000)
            };
            n.videos.push(videoObj);

            // 弾幕コメントと通常コメントを保存
            const allComments = [];
            (v.danmaku || []).forEach((text, i) => {
                allComments.push({
                    id: Utils.generateId(),
                    authorName: '',
                    text: text,
                    timestamp: this._randomTimestamp(v.duration),
                    color: this._DANMAKU_COLORS[Math.floor(Math.random() * this._DANMAKU_COLORS.length)]
                });
            });
            (v.comments || []).forEach(c => {
                allComments.push({
                    id: Utils.generateId(),
                    authorName: c.author || '匿名',
                    text: c.text || '',
                    timestamp: '',
                    color: null
                });
            });
            if (allComments.length > 0) {
                n.comments[videoId] = allComments;
            }
            // 上の数字と下のコメント一覧の件数が食い違わないように（AI の数字が実件数より小さいことがある）
            videoObj.commentCount = Math.max(videoObj.commentCount, allComments.length);
        });

        Utils.saveData();

        // イベント発射
        if (videos.length > 0 && typeof Utils !== 'undefined' && Utils.emitEvent) {
            const titles = videos.slice(0, 3).map(v => v.title).join('、');
            Utils.emitEvent('nico_video_published', 'niconico', { title: `新着${videos.length}本`, summary: titles });
        }

        Utils.showToast(I18n.t('t.nico_videos_generated', {n: videos.length}));
        this.switchTab('new', true);
    },

    // ===== AI生成: チャンネル =====
    async _generateChannels() {
        const worldContext = this._worldContext();
        Utils.showToast(I18n.t('t.nico_generating_channels', '⏳ チャンネル生成中...'));
        const n = this._ensureData();
        const existingChannels = (n.channels || []).map(c => c.name).join('、');

        const systemPrompt = `あなたはニコニコ動画のチャンネルをシミュレートするAIです。
以下の作品世界に対して、リアルなニコニコ動画チャンネル情報を生成してください。

## 作品世界の情報
${worldContext || '（世界観未設定 — キャラクター名・CP・ストーリーイベントなど具体的な作品情報を捏造しないこと。一般的なアニメ関連コンテンツとして生成すること）'}
${Utils.PROMPTS.infoAccessRule()}
${typeof Utils !== 'undefined' && Utils.getEventContextPrompt ? Utils.getEventContextPrompt(3, { excludeSource: 'niconico' }) : ''}

## 既存チャンネル（重複禁止）
${existingChannels || '（なし）'}

## 出力形式（厳守）
各チャンネルを ---CHANNEL--- で区切る。

---CHANNEL---
NAME: チャンネル名
EMOJI: チャンネルアイコン絵文字1つ
COLOR: アバター背景色（#から始まる6桁の16進カラーコード）
DESCRIPTION: チャンネル紹介文
SUBSCRIBERS: 登録者数（カンマなしの半角整数）

## ルール
- 2〜3チャンネルを生成すること
- 歌い手・実況者・MAD職人・VTuberなど、ニコニコで活動する個人の投稿者として、活動ジャンルがそれぞれ違うチャンネルにすること
- 名前の付け方、紹介文の長さと書き方は、投稿者ごとに差をつけること
- 登録者数は100〜100000の範囲で、規模にばらつきを持たせること
- 作品世界に関連した活動をしていること（この作品専門のチャンネルでも、普段の活動の延長でこの作品の動画も投稿しているチャンネルでもよい）
- 既存チャンネルと名前が重複しないこと
- 🚫 設定にないストーリーを捏造するな`;

        const messages = [{ role: 'user', content: 'ニコニコ動画チャンネルを生成してください。' }];
        const response = await Utils.callChatAPI(messages, systemPrompt);

        // 名前の重複は手動追加と同じく弾く（既存・同じ回の中とも）——重名だと動画が常に先頭のチャンネルに紐づいてしまう
        const taken = new Set((n.channels || []).map(c => c.name));
        const channels = this._parseChannels(response || '').filter(c => {
            if (taken.has(c.name)) return false;
            taken.add(c.name);
            return true;
        });
        if (channels.length === 0) {
            throw new Error('チャンネルが生成されませんでした');
        }

        channels.forEach(c => {
            const subs = Utils.parseCount(c.subscribers);
            n.channels.push({
                id: Utils.generateId(),
                name: c.name || 'unnamed',
                description: c.description || '',
                avatarEmoji: c.emoji || '📺',
                avatarColor: /^#[0-9a-fA-F]{6}$/.test(c.color || '') ? c.color : this._AVATAR_COLORS[Math.floor(Math.random() * this._AVATAR_COLORS.length)],
                subscriberCount: subs > 0 ? subs : Math.floor(Math.random() * 10000),
                videoCount: 0,
                createdAt: Date.now()
            });
        });

        Utils.saveData();
        Utils.showToast(I18n.t('t.nico_channels_generated', {n: channels.length}));
        this.switchTab('channel', true);
    },

    // ===== ランキング生成（既存動画から算出）=====
    _generateRankings() {
        const n = this._ensureData();
        const videos = (n.videos || []).slice();

        if (videos.length === 0) {
            Utils.showToast(I18n.t('t.nico_no_videos', '⚠️ 動画がありません'));
            return;
        }

        // 再生数でソートして上位10件
        videos.sort((a, b) => (b.views || 0) - (a.views || 0));
        const topVideos = videos.slice(0, 10);

        const ranking = {
            period: '週間',
            createdAt: Date.now(),
            items: topVideos.map((v, i) => ({
                videoId: v.id,
                rank: i + 1
            }))
        };

        n.rankings.push(ranking);
        Utils.saveData();
        Utils.showToast(I18n.t('t.nico_ranking_generated', '✓ ランキング生成完了'));
        this.switchTab('ranking', true);
    },

    // ===== AI生成: 追加コメント =====
    async _generateMoreComments(videoId) {
        const n = this._ensureData();
        const v = (n.videos || []).find(x => x.id === videoId);
        if (!v) return;

        // 连点防呆：同一视频的追加请求只跑一个（重复点会重复落库、コメント数も二重に加算）
        await Utils.withLock('nico_more_comments_' + videoId, async () => {
            try {
                Utils.showToast(I18n.t('t.nico_generating_comments', '⏳ コメント生成中...'));
                const worldContext = this._worldContext();
                const recent = (n.comments[videoId] || []).slice(-50);  // 只取最近50条去重、防 prompt 无上限膨胀
                const isDanmaku = c => !c.authorName && !!c.timestamp;
                const danmakuTexts = recent.filter(isDanmaku).map(c => c.text).join(' / ');
                const commentTexts = recent.filter(c => !isDanmaku(c)).map(c => c.text).join(' / ');

                const ch = this._getChannel(v.channelId);
                const isAudioDrama = v.type === 'audio-drama';
                const uploaderLine = isAudioDrama
                    ? `雑誌記事の音声ドラマ版（投稿：${v.uploaderName || ''}）`
                    : ch ? `${ch.name}（${ch.official ? '公式チャンネル' : '個人の投稿者'}）` : (v.uploaderName || '');
                const genreLine = isAudioDrama ? '音声ドラマ' : (this._GENRES_JA[v.genre] || v.genre);

                const systemPrompt = `あなたはニコニコ動画のコメント欄をシミュレートするAIです。
以下の動画に対するリアルなコメントを生成してください。

## 作品世界の情報
${worldContext || '（世界観未設定 — キャラクター名・CP・ストーリーイベントなど具体的な作品情報を捏造しないこと）'}
${Utils.PROMPTS.infoAccessRule()}

## 動画情報
タイトル: ${v.title}
投稿者: ${uploaderLine}
ジャンル: ${genreLine}
${isAudioDrama ? '' : `長さ: ${v.duration || ''}\n`}説明: ${String(v.description || '').slice(0, 200)}
タグ: ${(v.tags || []).join(', ')}

## 既存コメント（同じ内容を繰り返さないこと）
弾幕: ${danmakuTexts || '（なし）'}
コメント: ${commentTexts || '（なし）'}

## 出力形式（厳守）
各コメントを1行ずつ出力。弾幕コメントとテキストコメントを混ぜる。行頭に番号や記号を付けないこと。
フォーマット: DANMAKU:コメント本文 または COMMENT:視聴者名:コメント本文

## ルール
- 5〜8件のコメントを生成すること
- 弾幕コメントは、この動画を見ながら画面に流す短い反応
- テキストコメントは、感想・ツッコミ・補足など、弾幕より少し長い文章
- コメントの話題はこの動画の内容に沿わせること。作品世界のキャラ名やネタは、この動画に関係する範囲で使うこと
- 🚫 設定にないストーリーを捏造するな`;

                const messages = [{ role: 'user', content: `「${v.title}」のコメントを生成してください。` }];
                const response = await Utils.callChatAPI(messages, systemPrompt);
                const newComments = this._parseMoreComments(response || '', v.duration);

                if (newComments.length === 0) {
                    Utils.showToast(I18n.t('t.nico_comments_failed', '⚠️ コメント生成に失敗しました'));
                    return;
                }

                if (!n.comments[videoId]) n.comments[videoId] = [];
                n.comments[videoId].push(...newComments);

                // コメント数を更新（上の数字が下の一覧の件数より小さくならないように）
                v.commentCount = Math.max((v.commentCount || 0) + newComments.length, n.comments[videoId].length);

                Utils.saveData();
                Utils.showToast(I18n.t('t.nico_comments_added', {n: newComments.length}));

                // 動画詳細画面なら再描画
                if (AppState.currentScreen === 'niconico-detail' && this.currentVideoId === videoId) {
                    this.renderVideoDetail();
                }
            } catch (e) {
                console.error('[Niconico] Comment generation error:', e);
                Utils.showToast(I18n.t('t.nico_gen_error', '⚠️ 生成エラー: ') + (e && e.message || e), 4000);
            }
        }, () => Utils.showToast(I18n.t('t.nico_busy', '生成中です…')));
    },

    // 追加コメントの出力 → コメント配列。行頭の番号・箇条書き記号・**強調**、全角コロン、小文字の前缀も受ける。本文が空の行は捨てる
    _parseMoreComments(raw, duration) {
        const out = [];
        String(raw || '').split('\n').forEach(line => {
            const m = line.match(/^\s*(?:[-*・•]\s*|\d+[.)．、]\s*)?\**(DANMAKU|COMMENT)\**\s*[:：]\s*\**\s*([\s\S]*)$/i);
            if (!m) return;
            const rest = m[2].trim();
            if (!rest) return;
            if (m[1].toUpperCase() === 'DANMAKU') {
                out.push({
                    id: Utils.generateId(),
                    authorName: '',
                    text: rest,
                    timestamp: this._randomTimestamp(duration),
                    color: this._DANMAKU_COLORS[Math.floor(Math.random() * this._DANMAKU_COLORS.length)]
                });
            } else {
                const c = Utils.splitAuthorText(rest, '匿名');
                if (!c.text) return;
                out.push({ id: Utils.generateId(), authorName: c.author, text: c.text, timestamp: '', color: null });
            }
        });
        return out;
    },

    // ===== ユーザーコメント投稿 =====
    addComment(videoId) {
        const input = document.getElementById('nicoCommentInput');
        if (!input) return;
        const text = input.value.trim();
        if (!text) return;

        const n = this._ensureData();
        if (!n.comments[videoId]) n.comments[videoId] = [];

        const userName = n.settings.userName || 'ユーザー';
        n.comments[videoId].push({
            id: Utils.generateId(),
            authorName: userName,
            text: text,
            timestamp: '',
            color: null
        });

        // コメント数を更新
        const v = (n.videos || []).find(x => x.id === videoId);
        if (v) v.commentCount = (v.commentCount || 0) + 1;

        Utils.saveData();
        input.value = '';
        Utils.showToast(I18n.t('t.nico_commented', '💬 コメントしました'));

        // 再描画
        if (AppState.currentScreen === 'niconico-detail') {
            this.renderVideoDetail();
        }
    },

    // ===== マイリスト操作 =====
    toggleMylist(videoId) {
        const n = this._ensureData();
        const idx = n.mylist.indexOf(videoId);
        if (idx >= 0) {
            n.mylist.splice(idx, 1);
            const v = (n.videos || []).find(x => x.id === videoId);
            if (v) v.mylists = Math.max(0, (v.mylists || 0) - 1);
            Utils.showToast(I18n.t('t.nico_mylist_removed', 'マイリストから削除しました'));
        } else {
            n.mylist.push(videoId);
            const v = (n.videos || []).find(x => x.id === videoId);
            if (v) v.mylists = (v.mylists || 0) + 1;
            Utils.showToast(I18n.t('t.nico_mylist_added', '★ マイリストに追加しました'));
        }
        Utils.saveData();

        // 再描画
        if (AppState.currentScreen === 'niconico-detail') {
            this.renderVideoDetail();
        }
    },

    // ===== LINEで共有 =====
    shareToLine(videoId) {
        const n = this._ensureData();
        const video = (n.videos || []).find(v => v.id === videoId);
        if (!video) return;
        if (typeof LineTalk !== 'undefined') {
            LineTalk.showShareCharSelect('niconico', {
                title: video.title || '',
                emoji: video.emoji || '🎬',
                views: this._fmtNum(video.views || 0),
                videoId: video.id
            });
        }
    },

    // ===== チャンネルフォロー =====
    toggleFollowChannel(channelId) {
        const n = this._ensureData();
        const idx = (n.followedChannels || []).indexOf(channelId);
        if (idx >= 0) {
            n.followedChannels.splice(idx, 1);
            Utils.showToast(I18n.t('t.nico_unfollowed', 'フォロー解除しました'));
        } else {
            n.followedChannels.push(channelId);
            Utils.showToast(I18n.t('t.nico_followed', '★ フォローしました'));
        }
        Utils.saveData();

        if (AppState.currentScreen === 'niconico-channel') {
            this.renderChannelPage();
        }
    },

    // ===== 弾幕アニメーション =====
    startDanmaku(videoId) {
        const n = this._ensureData();
        const comments = (n.comments[videoId] || []).filter(c => c.color);
        if (comments.length === 0) {
            Utils.showToast(I18n.t('t.nico_no_danmaku', '弾幕コメントがありません'));
            return;
        }

        const track = document.getElementById('nicoDanmakuTrack');
        if (!track) return;

        // 前回の弾幕を停止
        this._stopDanmaku();
        this._danmakuActive = true;

        // プレースホルダーを非表示
        const placeholder = track.querySelector('.nico-danmaku-placeholder');
        if (placeholder) placeholder.style.display = 'none';

        // 各コメントを順次表示
        let delay = 0;
        comments.forEach((comment, i) => {
            const randomDelay = delay + Math.random() * 2000;
            const timerId = setTimeout(() => {
                if (!this._danmakuActive) return;

                const span = document.createElement('span');
                span.className = 'nico-danmaku';
                span.textContent = comment.text;
                span.style.color = comment.color || '#fff';
                span.style.top = Math.floor(Math.random() * 180) + 'px';
                const duration = 6 + Math.random() * 6;
                span.style.animationDuration = duration + 's';

                track.appendChild(span);

                // アニメーション終了後に削除
                setTimeout(() => {
                    if (span.parentNode) span.parentNode.removeChild(span);
                }, duration * 1000 + 100);
            }, randomDelay);

            delay += 500 + Math.random() * 1500;
        });

        // 全弾幕表示完了後にリセット
        this._danmakuTimer = setTimeout(() => {
            this._danmakuActive = false;
            if (placeholder) placeholder.style.display = '';
        }, delay + 15000);
    },

    _stopDanmaku() {
        this._danmakuActive = false;
        if (this._danmakuTimer) {
            clearTimeout(this._danmakuTimer);
            this._danmakuTimer = null;
        }
        const track = document.getElementById('nicoDanmakuTrack');
        if (track) {
            track.querySelectorAll('.nico-danmaku').forEach(el => el.remove());
            const placeholder = track.querySelector('.nico-danmaku-placeholder');
            if (placeholder) placeholder.style.display = '';
        }
    },

    // ═══════════════════════════════════════════════════════════
    // オーディオドラマ専用：詳細レンダー + 順次再生プレイヤー
    // ═══════════════════════════════════════════════════════════
    _audioPlayer: null,    // HTMLAudioElement
    _audioCurrentIdx: -1,
    _audioCurrentVideoId: null,
    _audioBlobUrls: [],    // 当前播放中的 blob URLs，离开时 revoke

    _renderAudioDramaDetail(content, v, n) {
        const segments = (v.audioSegments || []).filter(s => s.audioId);
        const inMylist = (n.mylist || []).includes(v.id);
        const tags = v.tags || [];
        const tagHtml = tags.length ? `<div class="nico-detail-tags">${tags.map(t => `<span class="nico-tag">${this._escHtml(t)}</span>`).join('')}</div>` : '';

        // segment 列表（点击跳转到该段）
        const segListHtml = segments.map((s, i) => `
            <div class="nico-audio-seg" data-idx="${i}" onclick="Niconico.playSegment(${i})">
                <span class="nico-audio-seg-idx">${(i + 1).toString().padStart(2, '0')}</span>
                <span class="nico-audio-seg-speaker">${this._escHtml(s.speaker || '')}</span>
                <span class="nico-audio-seg-text">${this._escHtml(s.text || '')}</span>
            </div>`).join('');

        content.innerHTML = `
        <div class="nico-audio-player-area">
            <div class="nico-audio-cover">${this._SVG.mic}</div>
            <div class="nico-audio-now" id="nicoAudioNow">
                <div class="nico-audio-now-speaker" id="nicoAudioNowSpeaker">—</div>
                <div class="nico-audio-now-text" id="nicoAudioNowText">${I18n.t('nico.audio_now_idle', '▶ 再生ボタンを押してください')}</div>
            </div>
            <div class="nico-audio-progress">
                <div class="nico-audio-progress-bar"><div class="nico-audio-progress-inner" id="nicoAudioProgressInner" style="width:0%"></div></div>
                <div class="nico-audio-progress-meta" id="nicoAudioProgressMeta">0 / ${segments.length}</div>
            </div>
            <div class="nico-audio-controls">
                <button class="glass-btn" onclick="Niconico.audioPrev()" title="${I18n.t('nico.audio_btn_prev_title', '前へ')}">⏮</button>
                <button class="glass-btn primary" id="nicoAudioPlayBtn" onclick="Niconico.audioPlayPause()">${I18n.t('nico.audio_btn_play', '▶ 再生')}</button>
                <button class="glass-btn" onclick="Niconico.audioNext()" title="${I18n.t('nico.audio_btn_next_title', '次へ')}">⏭</button>
                <button class="glass-btn" onclick="Niconico.audioRestart()" title="${I18n.t('nico.audio_btn_restart_title', '最初から')}">↺</button>
            </div>
        </div>

        <div class="nico-detail-info">
            <h2 class="nico-detail-title">${this._escHtml(v.title)}</h2>
            <div class="nico-detail-stats">
                <span class="nico-stat"><span class="nico-stat-icon">${this._SVG.mic}</span>${I18n.t('nico.audio_count_stat', { n: segments.length })}</span>
                <span>${I18n.t('nico.audio_duration_stat', { duration: this._escHtml(v.duration || '0:00') })}</span>
                <span>${this._timeAgo(v.uploadedAt)}</span>
            </div>
            <div class="nico-detail-uploader"><span>${this._escHtml(v.uploaderName || I18n.t('nico.uploader_unknown', '投稿者不明'))}</span></div>
            ${tagHtml}
            ${v.description ? `<div class="nico-detail-desc">${this._escHtml(v.description).replace(/\n/g, '<br>')}</div>` : ''}
            <div class="nico-detail-actions">
                <button class="glass-btn nico-action-btn ${inMylist ? 'active' : ''}" onclick="Niconico.toggleMylist('${v.id}')">
                    ${inMylist ? I18n.t('nico.btn_mylist_added', '★ マイリスト済') : I18n.t('nico.btn_mylist_add', '☆ マイリスト追加')}
                </button>
                <button class="glass-btn nico-action-btn danger-text" onclick="Niconico.deleteAudioDrama('${v.id}')">
                    <span class="nico-btn-icon">${this._SVG.trash}</span>${I18n.t('nico.audio_btn_delete', '削除')}
                </button>
            </div>
        </div>

        <div class="nico-audio-segments">
            <h3 class="nico-section-title">${I18n.t('nico.audio_section_segments', { n: segments.length })}</h3>
            <div class="nico-audio-seg-list">${segListHtml || `<div class="nico-comment-empty">${I18n.t('nico.audio_segments_empty', 'なし')}</div>`}</div>
        </div>`;

        this._audioCurrentVideoId = v.id;
        this._audioCurrentIdx = -1;
        this._updateSegHighlight();
    },

    // リアルPV動画プレイヤーを止める（Task 8）：他の動画を開く前に呼ぶ。src を外すだけで
    // VideoGen._urlCache の ObjectURL 自体は revoke しない（キャッシュはセッション中使い回す前提のため）
    _stopRealPlayer() {
        // 歌词字幕（六期 P2，niconico-pv-lyrics.js）：先停掉可能在跑的字幕 rAF 循环，再处理 videoEl 本身——
        // 即使当前没有 videoEl（比如已经不在详情页）也要清一次，防止上一个视频的循环悬空继续跑
        if (this._pvLyricDetach) this._pvLyricDetach();
        const videoEl = document.getElementById('nicoRealPlayer');
        if (!videoEl) return;
        try { videoEl.pause(); } catch (e) { }
        videoEl.removeAttribute('src');
        try { videoEl.load(); } catch (e) { }
    },

    _stopAudioDrama() {
        if (this._audioPlayer) {
            try { this._audioPlayer.pause(); } catch (e) { }
            this._audioPlayer.src = '';
            this._audioPlayer = null;
        }
        this._audioBlobUrls.forEach(u => { try { URL.revokeObjectURL(u); } catch (e) { } });
        this._audioBlobUrls = [];
        this._audioCurrentIdx = -1;
        this._audioCurrentVideoId = null;
    },

    async playSegment(idx) {
        const n = this._ensureData();
        const v = (n.videos || []).find(x => x.id === this._audioCurrentVideoId);
        if (!v) return;
        const segments = (v.audioSegments || []).filter(s => s.audioId);
        if (idx < 0 || idx >= segments.length) return;

        const seg = segments[idx];
        const blob = await TTSEngine.getAudio(seg.audioId);
        if (!blob) {
            Utils.showToast(I18n.t('t.nico_audio_not_found', '音声ファイルが見つかりませんでした'));
            return;
        }
        const url = URL.createObjectURL(blob);
        this._audioBlobUrls.push(url);

        if (this._audioPlayer) {
            try { this._audioPlayer.pause(); } catch (e) { }
        }
        this._audioPlayer = new Audio(url);
        if (window.AudioCoordinator) AudioCoordinator.register(this._audioPlayer);
        this._audioPlayer.onended = () => {
            // 自动播放下一段（带 150ms 间隔感觉自然）
            setTimeout(() => this.audioNext(), 150);
        };
        this._audioPlayer.onerror = () => {
            console.warn('[Niconico] audio playback error', seg);
            setTimeout(() => this.audioNext(), 150);
        };
        try {
            await this._audioPlayer.play();
        } catch (e) {
            console.warn('[Niconico] play() rejected', e);
        }

        this._audioCurrentIdx = idx;
        this._updateNowPlaying(seg, idx, segments.length);
        this._updateSegHighlight();

        const playBtn = document.getElementById('nicoAudioPlayBtn');
        if (playBtn) playBtn.textContent = I18n.t('nico.audio_btn_pause', '⏸ 一時停止');
    },

    audioPlayPause() {
        const n = this._ensureData();
        const v = (n.videos || []).find(x => x.id === this._audioCurrentVideoId);
        if (!v) return;
        const segments = (v.audioSegments || []).filter(s => s.audioId);
        if (segments.length === 0) return;

        if (this._audioPlayer && !this._audioPlayer.paused) {
            this._audioPlayer.pause();
            const playBtn = document.getElementById('nicoAudioPlayBtn');
            if (playBtn) playBtn.textContent = I18n.t('nico.audio_btn_continue', '▶ 続き');
            return;
        }
        if (this._audioPlayer && this._audioPlayer.paused && this._audioCurrentIdx >= 0) {
            this._audioPlayer.play().catch(e => console.warn(e));
            const playBtn = document.getElementById('nicoAudioPlayBtn');
            if (playBtn) playBtn.textContent = I18n.t('nico.audio_btn_pause', '⏸ 一時停止');
            return;
        }
        // 从头开始
        this.playSegment(0);
    },

    audioNext() {
        const n = this._ensureData();
        const v = (n.videos || []).find(x => x.id === this._audioCurrentVideoId);
        if (!v) return;
        const segments = (v.audioSegments || []).filter(s => s.audioId);
        const next = this._audioCurrentIdx + 1;
        if (next >= segments.length) {
            // 全部播完
            if (this._audioPlayer) { try { this._audioPlayer.pause(); } catch (e) { } }
            const playBtn = document.getElementById('nicoAudioPlayBtn');
            if (playBtn) playBtn.textContent = I18n.t('nico.audio_btn_again', '▶ もう一度');
            this._audioCurrentIdx = -1;
            this._updateNowPlaying(null, segments.length, segments.length);
            this._updateSegHighlight();
            return;
        }
        this.playSegment(next);
    },

    audioPrev() {
        const prev = Math.max(0, this._audioCurrentIdx - 1);
        this.playSegment(prev);
    },

    audioRestart() {
        this.playSegment(0);
    },

    _updateNowPlaying(seg, idx, total) {
        const speakerEl = document.getElementById('nicoAudioNowSpeaker');
        const textEl = document.getElementById('nicoAudioNowText');
        const inner = document.getElementById('nicoAudioProgressInner');
        const meta = document.getElementById('nicoAudioProgressMeta');
        if (!seg) {
            if (speakerEl) speakerEl.textContent = '—';
            if (textEl) textEl.textContent = I18n.t('nico.audio_now_done', '▶ 終了');
        } else {
            if (speakerEl) speakerEl.textContent = seg.speaker || '';
            if (textEl) textEl.textContent = seg.text || '';
        }
        const pct = total > 0 ? Math.round(((seg ? idx + 1 : total) / total) * 100) : 0;
        if (inner) inner.style.width = pct + '%';
        if (meta) meta.textContent = `${seg ? idx + 1 : total} / ${total}`;
    },

    _updateSegHighlight() {
        document.querySelectorAll('.nico-audio-seg').forEach(el => {
            const i = parseInt(el.dataset.idx, 10);
            el.classList.toggle('is-current', i === this._audioCurrentIdx);
        });
    },

    async deleteAudioDrama(videoId) {
        if (!confirm(I18n.t('nico.audio_confirm_delete', 'このオーディオドラマを削除しますか？\n音声ファイルもすべて削除されます。'))) return;
        const n = this._ensureData();
        const v = (n.videos || []).find(x => x.id === videoId);
        if (!v) return;
        await this._cleanupAudioDramaAudio(v);
        n.videos = n.videos.filter(x => x.id !== videoId);
        n.mylist = (n.mylist || []).filter(id => id !== videoId);
        // 解除 article 上的 audioDramaId 引用
        const articles = AppState.data.magazineData?.articles || [];
        articles.forEach(a => { if (a.audioDramaId === videoId) a.audioDramaId = null; });
        Utils.saveData();
        this._stopAudioDrama();
        Utils.showToast(I18n.t('t.nico_deleted', '削除しました'));
        Navigation.goTo('niconico');
    },

    // ===== パーサー: 動画 =====
    // フィールド名は _VIDEO_KEYS のものだけを区切りとして認める（説明文中の「BGM: 〜」行で切れない）。説明文と訳は複数行可
    _parseVideos(raw) {
        const blocks = String(raw || '').split('---VIDEO---').filter(b => b.trim());
        const videos = [];

        blocks.forEach(block => {
            const f = Utils.parseKeyedFields(block, this._VIDEO_KEYS, ['DESCRIPTION', 'DESC_TL']);
            const get = (key) => f[key] || '';

            const title = get('TITLE');
            if (!title) return;

            const danmaku = [];
            for (let i = 1; i <= 5; i++) {
                const d = get(`DANMAKU_${i}`);
                if (d) danmaku.push(d);
            }

            const comments = [];
            for (let i = 1; i <= 3; i++) {
                const c = get(`COMMENT_${i}`);
                if (c) {
                    const sp = Utils.splitAuthorText(c, '匿名');
                    if (sp.text) comments.push(sp);
                }
            }

            const genre = get('GENRE');
            const validGenres = this._GENRE_KEYS;
            const duration = get('DURATION');

            videos.push({
                title,
                titleTl: get('TITLE_TL') || null,
                uploaderName: get('UPLOADER'),
                genre: validGenres.includes(genre) ? genre : 'other',
                emoji: get('EMOJI') || '🎬',
                tags: Utils.splitTags(get('TAGS')),
                description: get('DESCRIPTION'),
                descTl: get('DESC_TL') || null,
                views: get('VIEWS'),
                commentCount: get('COMMENTS_COUNT'),
                mylists: get('MYLISTS'),
                duration: /^\d{1,3}:\d{2}(:\d{2})?$/.test(duration) ? duration : '3:00',
                danmaku,
                comments
            });
        });

        return videos;
    },

    // ===== パーサー: チャンネル =====
    _parseChannels(raw) {
        const blocks = String(raw || '').split('---CHANNEL---').filter(b => b.trim());
        const channels = [];

        blocks.forEach(block => {
            const f = Utils.parseKeyedFields(block, this._CHANNEL_KEYS, ['DESCRIPTION']);
            const get = (key) => f[key] || '';

            const name = get('NAME');
            if (!name) return;

            channels.push({
                name,
                emoji: get('EMOJI') || '📺',
                color: get('COLOR') || '',
                description: get('DESCRIPTION'),
                subscribers: get('SUBSCRIBERS')
            });
        });

        return channels;
    },

    // ===== ヘルパー =====
    _getChannel(id) {
        if (!id) return null;
        return (this._ensureData().channels || []).find(c => c.id === id) || null;
    },

    // 收口：转发 Utils.escapeHtml（str||'' 保留原 falsy→'' 语义）
    _escHtml(str) {
        return Utils.escapeHtml(str || '');
    },

    _fmtNum(num) {
        const n = parseInt(num) || 0;
        if (n >= 1000000) return (n / 1000000).toFixed(1).replace(/\.0$/, '') + 'M';
        if (n >= 1000) return (n / 1000).toFixed(1).replace(/\.0$/, '') + 'K';
        return String(n);
    },

    _timeAgo(ts) {
        if (!ts) return '';
        const diff = Date.now() - ts;
        const min = Math.floor(diff / 60000);
        if (min < 1) return I18n.t('nico.time_now', '今');
        if (min < 60) return I18n.t('nico.time_min', { n: min });
        const hr = Math.floor(min / 60);
        if (hr < 24) return I18n.t('nico.time_hour', { n: hr });
        return I18n.t('nico.time_day', { n: Math.floor(hr / 24) });
    },

    // 秒数 → 'M:SS'（PV投稿の task.duration は秒単位の数値。既存の duration 表記・_randomTimestamp と同じ形式に揃える）
    _fmtDuration(sec) {
        const s = Math.max(0, parseInt(sec, 10) || 0);
        const m = Math.floor(s / 60);
        const ss = String(s % 60).padStart(2, '0');
        return `${m}:${ss}`;
    },

    // duration は M:SS か H:MM:SS。1 時間以上の動画は H:MM:SS で返す
    _randomTimestamp(duration) {
        if (!duration) return '0:00';
        const totalSec = String(duration).split(':').reduce((acc, p) => acc * 60 + (parseInt(p, 10) || 0), 0);
        if (totalSec <= 0) return '0:00';
        const randSec = Math.floor(Math.random() * totalSec);
        const h = Math.floor(randSec / 3600);
        const m = Math.floor((randSec % 3600) / 60);
        const s = String(randSec % 60).padStart(2, '0');
        return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
    }
};
