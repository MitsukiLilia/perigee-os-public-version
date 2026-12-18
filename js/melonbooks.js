// ========================================================
// メロンブックス (Melonbooks) — 同人ショップシミュレーター
// ========================================================

const Melonbooks = {
    // 情報アクセス制限ルール → 见 Utils.PROMPTS.infoAccessRule()

    currentTab: 'new',
    _filterFollowed: false,
    currentProductId: null,
    currentCircleId: null,
    currentEventId: null,
    _isGenerating: false,   // 并发锁：AI 生成中、防双击重复触发导致数据双写

    // ===== 定数 =====
    // goods（グッズ）は旧データ表示用に残す。新規生成では使わない — 周边は将来の Mercari モジュールへ
    get _PRODUCT_TYPES() {
        return {
            novel: I18n.t('melon.type_novel', '小説'),
            manga: I18n.t('melon.type_manga', '漫画'),
            goods: I18n.t('melon.type_goods', 'グッズ'),
            music: I18n.t('melon.type_music_cd', '音楽CD'),
            anthology: I18n.t('melon.type_anthology', 'アンソロジー')
        };
    },
    // AI prompt 用：写死日文（"会进 LLM 的不翻"铁律 — 跟 systemPrompt 同等待遇）
    _PRODUCT_TYPES_JA: {
        novel: '小説',
        manga: '漫画',
        goods: 'グッズ',
        music: '音楽CD',
        anthology: 'アンソロジー'
    },
    // AI が新規生成できる商品タイプ（goods を含まない）
    _GENERATABLE_TYPES: ['novel', 'manga', 'music', 'anthology'],
    get _EVENT_TYPES() {
        return {
            comike: I18n.t('melon.event_comiket', 'コミックマーケット'),
            only: I18n.t('melon.event_only', 'オンリーイベント'),
            online: I18n.t('melon.event_online', 'オンライン即売会'),
            other: I18n.t('melon.event_other', 'その他')
        };
    },
    // AI prompt 用：写死日文
    _EVENT_TYPES_JA: {
        comike: 'コミックマーケット',
        only: 'オンリーイベント',
        online: 'オンライン即売会',
        other: 'その他'
    },
    // 即売会の档期（phase）— 告知 → 開催間近 → 開催中 → 終了
    get _EVENT_PHASE_LABELS() {
        return {
            announced: I18n.t('melon.phase_announced', '告知'),
            preopen: I18n.t('melon.phase_preopen', '開催間近'),
            open: I18n.t('melon.phase_open', '開催中'),
            closed: I18n.t('melon.phase_closed', '終了')
        };
    },
    _EVENT_PHASE_COLORS: {
        announced: '#6c757d',
        preopen: '#0d6efd',
        open: '#198754',
        closed: '#adb5bd'
    },
    _EVENT_PHASE_ORDER: ['announced', 'preopen', 'open', 'closed'],
    // 線描 SVG アイコン（emoji 廃止 — currentColor 継承で主題色に追従）
    _SVG: {
        book: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4h12a2 2 0 0 1 2 2v15H6a2 2 0 0 1-2-2V4z"/><path d="M18 7v14"/><path d="M8 8.5h7M8 11.5h7"/></svg>',
        chart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4v16h16"/><rect x="7.5" y="12" width="3" height="5"/><rect x="12.5" y="8" width="3" height="9"/><path d="M18.5 5v12"/></svg>',
        list: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1.1"/><circle cx="4.5" cy="12" r="1.1"/><circle cx="4.5" cy="18" r="1.1"/></svg>',
        palette: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a9 9 0 1 0 0 18c1.4 0 2-.9 2-1.8 0-.5-.2-.9-.5-1.2-.3-.4-.5-.8-.5-1.3 0-1 .8-1.7 1.8-1.7H17a4 4 0 0 0 4-4c0-4.4-4-8-9-8z"/><circle cx="8" cy="10" r="1.1"/><circle cx="12" cy="7.5" r="1.1"/><circle cx="16" cy="10" r="1.1"/></svg>',
        event: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3 21h18"/><path d="M5 21V9l7-5 7 5v12"/><path d="M10 21v-6h4v6"/></svg>',
        cart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="9.5" cy="20" r="1.4"/><circle cx="17" cy="20" r="1.4"/><path d="M3 4h2.2l2.6 11.5h9.4L19 7.5H6"/></svg>',
        trophy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M7 4h10v4.5a5 5 0 0 1-10 0V4z"/><path d="M7 6.2H4.2v1.6a3 3 0 0 0 3 3M17 6.2h2.8v1.6a3 3 0 0 1-3 3"/><path d="M9.5 16h5M10.5 20h3M12 16.2v3.6"/></svg>',
        comment: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5h16a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H9l-4.5 4V6a1 1 0 0 1 1-1z"/><path d="M8 10h8M8 13h5"/></svg>'
    },
    get _STATUS_LABELS() {
        return {
            upcoming: I18n.t('melon.status_upcoming', '告知'),
            preorder: I18n.t('melon.status_preorder', '予約受付中'),
            on_sale: I18n.t('melon.status_on_sale', '販売中'),
            mail_order: I18n.t('melon.status_mail_order', '通販開始'),
            sold_out: I18n.t('melon.status_sold_out', '完売')
        };
    },
    _STATUS_COLORS: {
        upcoming: '#6c757d',
        preorder: '#0d6efd',
        on_sale: '#198754',
        mail_order: '#e8530e',
        sold_out: '#dc3545'
    },
    _AVATAR_COLORS: [
        '#e8530e', '#d63384', '#6f42c1', '#0d6efd', '#198754',
        '#20c997', '#fd7e14', '#6610f2', '#0dcaf0', '#dc3545'
    ],
    // ===== データ初期化 =====
    _ensureData() {
        const d = AppState.data;
        if (!d.melonbooksData) d.melonbooksData = {};
        const m = d.melonbooksData;
        if (!m.circles) m.circles = [];
        if (!m.products) m.products = [];
        if (!m.events) m.events = [];
        if (!m.rankings) m.rankings = [];
        if (!m.favorites) m.favorites = [];
        if (!m.followedCircleIds) m.followedCircleIds = [];
        if (!m.features) m.features = [];
        if (!m.cart) m.cart = [];
        if (!m.purchaseHistory) m.purchaseHistory = [];
        if (!m.settings) m.settings = { shopName: I18n.t('melon.shop_name', 'メロンブックス') };
        // 旧データ移行：phase 档期字段がない即売会に補完（冪等 — 「phase キーの有無」で判定）
        (m.events || []).forEach(ev => {
            if (typeof ev.phase === 'undefined') {
                ev.phase = (ev.isUpcoming !== false) ? 'announced' : 'closed';
                ev.phasePlotId = null;
                ev.closedAtPlotCount = (ev.phase === 'closed')
                    ? (((AppState.data.broadcast && AppState.data.broadcast.plotProgress) || []).length)
                    : null;
            }
        });
        return m;
    },

    // ===== 初期化 =====
    init() {
        this._ensureData();
        const titleEl = document.getElementById('melonbooksTitle');
        if (titleEl) titleEl.textContent = this._ensureData().settings.shopName || I18n.t('melon.shop_name', 'メロンブックス');
        this._updateCartBadge();
        this.switchTab(this.currentTab, true);
    },

    // ===== タブ切替 =====
    switchTab(tab, rerender = true) {
        this.currentTab = tab;
        ['new', 'ranking', 'event', 'circle'].forEach(t => {
            const btn = document.getElementById(`melonTab${t.charAt(0).toUpperCase() + t.slice(1)}`);
            if (btn) btn.classList.toggle('active', t === tab);
        });
        if (rerender) this._renderCurrentTab();
    },

    _renderCurrentTab() {
        const container = document.getElementById('melonbooksContent');
        if (!container) return;
        switch (this.currentTab) {
            case 'new': this.renderNewProducts(container); break;
            case 'ranking': this.renderRankings(container); break;
            case 'event': this.renderEvents(container); break;
            case 'circle': this.renderCircles(container); break;
        }
        this._loadGeneratedCovers(container);
    },

    // ===== 新着タブ =====
    renderNewProducts(container) {
        const m = this._ensureData();
        let products = (m.products || []).slice().reverse();
        const hasFollows = (m.followedCircleIds || []).length > 0;

        if (products.length === 0) {
            container.innerHTML = `
                <div class="melon-empty">
                    <div class="empty-state-icon">${this._SVG.cart}</div>
                    <div class="empty-state-text">${I18n.t('melon.empty_no_products', 'まだ商品がありません')}</div>
                    <div class="empty-state-hint">${I18n.t('melon.empty_no_products_hint', '右上の「+」から商品を生成できます')}</div>
                </div>`;
            return;
        }

        // フォロー中フィルター
        const filterHtml = hasFollows ? `
            <div class="melon-filter-bar">
                <button class="melon-filter-btn ${this._filterFollowed ? 'active' : ''}" onclick="Melonbooks._toggleFollowFilter()">
                    ${this._filterFollowed ? I18n.t('melon.filter_following_on', '★ フォロー中のみ') : I18n.t('melon.filter_following_off', '☆ フォロー中のみ')}
                </button>
            </div>` : '';

        if (this._filterFollowed && hasFollows) {
            products = products.filter(p => (m.followedCircleIds || []).includes(p.circleId));
        }

        // 特集バナー（最新3件）
        const features = (m.features || []).slice().reverse().slice(0, 3);
        const featuresHtml = features.length > 0 ? `
            <div class="melon-features-banner">
                ${features.map(f => `
                    <div class="melon-feature-banner-card" onclick="Melonbooks.openFeature('${f.id}')">
                        <span class="melon-feature-banner-icon">${this._SVG.list}</span>
                        <span class="melon-feature-banner-title">${this._escHtml(f.title)}</span>
                    </div>`).join('')}
            </div>` : '';

        const gridHtml = products.length > 0
            ? `<div class="melon-product-grid">${products.map(p => this._renderProductCard(p)).join('')}</div>`
            : `<div class="melon-empty"><div class="empty-state-text">${I18n.t('melon.empty_followed_none', 'フォロー中のサークルの商品はありません')}</div></div>`;

        container.innerHTML = featuresHtml + filterHtml + gridHtml;
    },

    _toggleFollowFilter() {
        this._filterFollowed = !this._filterFollowed;
        this._renderCurrentTab();
    },

    // 書影風封面占位（emoji 廃止 — 米白底 + 标题 serif + 橙细线 + 类型小字）
    _coverPlaceholder(p, variant) {
        const typeLabel = this._PRODUCT_TYPES[p.type] || p.type || '';
        const cls = variant === 'detail' ? 'melon-bookish is-detail' : 'melon-bookish';
        return `<div class="${cls}">
            <div class="melon-bookish-title">${this._escHtml(p.title || '')}</div>
            <div class="melon-bookish-meta"><span class="melon-bookish-rule"></span><span class="melon-bookish-type">${this._escHtml(typeLabel)}</span></div>
        </div>`;
    },

    // 一覧用の小さい表紙（ランキング・特集）：生成済みの表紙があればそれを、無ければ文字のプレースホルダ
    _miniCover(p) {
        return p.generatedCoverId
            ? `<img src="" data-illust-id="${this._escHtml(p.generatedCoverId)}" class="melon-cover-img" alt="${this._escHtml(p.title || '')}">`
            : this._coverPlaceholder(p, 'mini');
    },

    _renderProductCard(p) {
        const circle = this._getCircle(p.circleId);
        const isFav = (this._ensureData().favorites || []).includes(p.id);
        const status = p.status || 'on_sale';
        const statusLabel = this._STATUS_LABELS[status] || status;
        const statusColor = this._STATUS_COLORS[status] || '#198754';
        const newBadge = p.isNew ? `<span class="melon-new-badge">${I18n.t('melon.new_badge', '新刊')}</span>` : '';
        const r18Badge = p.rating === 'R18' ? '<span class="melon-r18-badge">R18</span>' : '';
        const statusBadge = `<span class="melon-status-badge" style="background:${statusColor}">${statusLabel}</span>`;
        return `
        <div class="melon-product-card" onclick="Melonbooks.openProduct('${p.id}')">
            <div class="melon-cover${p.generatedCoverId ? ' melon-cover-generated' : ''}">
                ${p.generatedCoverId
                    ? `<img src="" data-illust-id="${p.generatedCoverId}" class="melon-cover-img" alt="${this._escHtml(p.title)}">`
                    : this._coverPlaceholder(p)}
                ${newBadge}${r18Badge}
            </div>
            <div class="melon-product-info">
                <div class="melon-product-title">${this._escHtml(p.title)}</div>
                <div class="melon-product-circle">${this._escHtml(circle ? circle.name : I18n.t('melon.circle_unknown', '不明サークル'))}</div>
                <div class="melon-product-meta">
                    <span class="melon-price">${this._escHtml(p.price || '¥---')}</span>
                    ${statusBadge}
                </div>
            </div>
        </div>`;
    },

    // ===== ランキングタブ =====
    renderRankings(container) {
        const m = this._ensureData();
        const rankings = m.rankings || [];

        if (rankings.length === 0) {
            container.innerHTML = `
                <div class="melon-empty">
                    <div class="empty-state-icon">${this._SVG.trophy}</div>
                    <div class="empty-state-text">${I18n.t('melon.empty_no_rankings', 'ランキングがありません')}</div>
                    <div class="empty-state-hint">${I18n.t('melon.empty_no_rankings_hint', '「+」からランキングを生成できます')}</div>
                </div>`;
            return;
        }

        // 最新のランキングを表示
        const latest = rankings[rankings.length - 1];
        container.innerHTML = `
            <div class="melon-ranking-header">
                <div class="melon-ranking-title"><span class="melon-ranking-title-icon">${this._SVG.chart}</span>${this._escHtml(latest.title || I18n.t('melon.ranking_default_title', '週間ランキング'))}</div>
                <div class="melon-ranking-date">${this._timeAgo(latest.createdAt)}</div>
            </div>
            <div class="melon-ranking-list">
                ${(latest.items || []).map((item, i) => {
                    const product = (m.products || []).find(p => p.id === item.productId);
                    const circle = product ? this._getCircle(product.circleId) : null;
                    const rankNum = i + 1;
                    const rankCls = rankNum <= 3 ? `melon-rank-badge top-${rankNum}` : 'melon-rank-badge';
                    const cover = product ? this._miniCover(product) : '<div class="melon-bookish is-mini"></div>';
                    return `
                    <div class="melon-ranking-item" onclick="${product ? `Melonbooks.openProduct('${product.id}')` : ''}">
                        <span class="${rankCls}">${rankNum}</span>
                        <div class="melon-ranking-cover">${cover}</div>
                        <div class="melon-ranking-info">
                            <div class="melon-ranking-item-title">${this._escHtml(item.title || (product ? product.title : '???'))}</div>
                            <div class="melon-ranking-item-circle">${this._escHtml(circle ? circle.name : '')}</div>
                            <div class="melon-ranking-comment">${this._escHtml(item.comment || '')}</div>
                        </div>
                    </div>`;
                }).join('')}
            </div>`;
    },

    // ===== イベントタブ =====
    renderEvents(container) {
        const m = this._ensureData();
        const events = (m.events || []).slice().reverse();

        if (events.length === 0) {
            container.innerHTML = `
                <div class="melon-empty">
                    <div class="empty-state-icon">${this._SVG.event}</div>
                    <div class="empty-state-text">${I18n.t('melon.empty_no_events', 'イベント情報がありません')}</div>
                    <div class="empty-state-hint">${I18n.t('melon.empty_no_events_hint', '「+」からイベントを生成できます')}</div>
                </div>`;
            return;
        }

        container.innerHTML = events.map(ev => {
            const circleCount = (ev.circleIds || []).length;
            const typeLabel = this._EVENT_TYPES[ev.type] || ev.type;
            const phase = ev.phase || 'announced';
            const phaseLabel = this._EVENT_PHASE_LABELS[phase] || phase;
            const phaseColor = this._EVENT_PHASE_COLORS[phase] || '#6c757d';
            return `
            <div class="melon-event-card" onclick="Melonbooks.openEvent('${ev.id}')">
                <div class="melon-event-date-banner">
                    <span class="melon-event-type-badge">${this._escHtml(typeLabel)}</span>
                    <span class="melon-event-date">${this._escHtml(ev.date || I18n.t('melon.date_tba', '日程未定'))}</span>
                </div>
                <div class="melon-event-info">
                    <div class="melon-event-info-head">
                        <span class="melon-event-name">${this._escHtml(ev.name)}</span>
                        <span class="melon-event-phase-badge" style="background:${phaseColor}">${this._escHtml(phaseLabel)}</span>
                    </div>
                    <div class="melon-event-venue">${this._escHtml(ev.venue || '')}</div>
                    <div class="melon-event-circles">${I18n.t('melon.circle_count_unit', { n: circleCount })}</div>
                </div>
            </div>`;
        }).join('');
    },

    // ===== サークルタブ =====
    renderCircles(container) {
        const m = this._ensureData();
        const circles = (m.circles || []).slice().reverse();

        if (circles.length === 0) {
            container.innerHTML = `
                <div class="melon-empty">
                    <div class="empty-state-icon">${this._SVG.palette}</div>
                    <div class="empty-state-text">${I18n.t('melon.empty_no_circles', 'サークルがありません')}</div>
                    <div class="empty-state-hint">${I18n.t('melon.empty_no_circles_hint', '「+」からサークルを生成できます')}</div>
                </div>`;
            return;
        }

        container.innerHTML = circles.map(c => {
            const productCount = (m.products || []).filter(p => p.circleId === c.id).length;
            const isFollowed = (m.followedCircleIds || []).includes(c.id);
            const tags = (c.tags || []).slice(0, 3).map(t => `<span class="melon-circle-tag">${this._escHtml(t)}</span>`).join('');
            return `
            <div class="melon-circle-item" onclick="Melonbooks.openCircle('${c.id}')">
                <div class="melon-circle-avatar" style="background:${c.avatarColor || '#e8530e'}">${this._escHtml(c.avatarLetter || c.name.charAt(0))}</div>
                <div class="melon-circle-info">
                    <div class="melon-circle-name">${isFollowed ? '★ ' : ''}${this._escHtml(c.name)}</div>
                    <div class="melon-circle-author">${this._escHtml(c.author || '')}</div>
                    <div class="melon-circle-meta">${tags} <span class="melon-circle-count">${I18n.t('melon.work_count_unit', { n: productCount })}</span></div>
                </div>
            </div>`;
        }).join('');
    },

    // ===== 商品詳細ページ =====
    openProduct(id) {
        this.currentProductId = id;
        Navigation.goTo('melonbooks-detail');
    },

    renderProductDetail() {
        const m = this._ensureData();
        const p = (m.products || []).find(x => x.id === this.currentProductId);
        if (!p) { Navigation.goTo('melonbooks'); return; }

        const circle = this._getCircle(p.circleId);
        const isFav = (m.favorites || []).includes(p.id);
        const titleEl = document.getElementById('melonDetailTitle');
        if (titleEl) titleEl.textContent = p.title || I18n.t('melon.header_detail', '商品詳細');
        const favBtn = document.getElementById('melonFavBtn');
        if (favBtn) favBtn.classList.toggle('active', isFav);

        const content = document.getElementById('melonDetailContent');
        if (!content) return;

        // 同じサークルの他の作品
        const sameCircle = (m.products || []).filter(x => x.circleId === p.circleId && x.id !== p.id).slice(0, 4);

        const status = p.status || 'on_sale';
        const statusLabel = this._STATUS_LABELS[status] || status;
        const statusColor = this._STATUS_COLORS[status] || '#198754';
        const inCart = (m.cart || []).some(c => c.productId === p.id);
        const pixivData = AppState.data.pixivData;
        const linkedNovel = p.pixivNovelId ? ((pixivData && pixivData.novels) || []).find(n => n.id === p.pixivNovelId) : null;

        content.innerHTML = `
        <div class="melon-detail-cover${p.generatedCoverId ? ' melon-cover-generated' : ''}"${p.generatedCoverId ? ` onclick="Melonbooks._viewFullCover('${p.generatedCoverId}')"` : ''}>
            ${p.generatedCoverId
                ? `<img src="" data-illust-id="${p.generatedCoverId}" class="melon-detail-cover-img" alt="${this._escHtml(p.title)}">`
                : this._coverPlaceholder(p, 'detail')}
            ${p.isNew ? `<span class="melon-new-badge">${I18n.t('melon.new_badge', '新刊')}</span>` : ''}
            ${p.rating === 'R18' ? '<span class="melon-r18-badge">R18</span>' : ''}
        </div>

        <div class="melon-detail-info-card">
            <h2 class="melon-detail-product-title">${this._escHtml(p.title)}</h2>
            <div class="melon-detail-circle" onclick="Melonbooks.openCircle('${p.circleId}')">
                ${circle ? `<span class="melon-circle-avatar-sm" style="background:${circle.avatarColor || '#e8530e'}">${this._escHtml(circle.avatarLetter || circle.name.charAt(0))}</span>` : ''}
                <span>${this._escHtml(circle ? circle.name : I18n.t('melon.author_unknown', '不明'))}</span>
            </div>
            <div class="melon-stock-row">
                <span class="melon-stock-label">${I18n.t('melon.stock_label', '発売状態')}</span>
                <span class="melon-stock-status" style="color:${statusColor}"><span class="melon-stock-dot"></span>${statusLabel}</span>
                ${p.statusPlotId ? `<span class="melon-status-hint">${I18n.t('melon.status_hint_plot', '剧情更新で状態が変わります')}</span>` : ''}
            </div>

            <div class="melon-detail-specs">
                <div class="melon-spec"><span class="melon-spec-label">${I18n.t('melon.spec_price', '価格')}</span><span class="melon-spec-value melon-price">${this._escHtml(p.price || '---')}</span></div>
                <div class="melon-spec"><span class="melon-spec-label">${I18n.t('melon.spec_type', '種類')}</span><span class="melon-spec-value">${this._PRODUCT_TYPES[p.type] || p.type}</span></div>
                ${p.pageCount ? `<div class="melon-spec"><span class="melon-spec-label">${I18n.t('melon.spec_pages', 'ページ数')}</span><span class="melon-spec-value">${p.pageCount}p</span></div>` : ''}
                ${p.size ? `<div class="melon-spec"><span class="melon-spec-label">${I18n.t('melon.spec_format', '判型')}</span><span class="melon-spec-value">${this._escHtml(p.size)}</span></div>` : ''}
${(Array.isArray(p.characters) && p.characters.length) ? `<div class="melon-spec"><span class="melon-spec-label">${I18n.t('melon.spec_characters', 'キャラクター')}</span><span class="melon-spec-value">${this._escHtml(p.characters.join('、'))}</span></div>` : ''}
                ${p.rating ? `<div class="melon-spec"><span class="melon-spec-label">${I18n.t('melon.spec_age_rating', '年齢制限')}</span><span class="melon-spec-value">${p.rating === 'R18' ? I18n.t('melon.rating_r18', 'R-18') : I18n.t('melon.rating_all', '全年齢')}</span></div>` : ''}
            </div>

            ${(p.tags || []).length > 0 ? `<div class="melon-detail-tags">${p.tags.map(t => `<span class="melon-tag">${this._escHtml(t)}</span>`).join('')}</div>` : ''}
        </div>

        ${p.sampleText ? `
        <div class="melon-detail-section">
            <h3 class="melon-section-title">${I18n.t('melon.detail_section_sample', 'あらすじ・サンプル')}</h3>
            <div class="melon-sample-text">${this._escHtml(p.sampleText).replace(/\n/g, '<br>')}
            ${p.sampleTextTl ? `<details class="tw-tl-block" style="margin-top:6px;"><summary class="tw-tl-btn">${I18n.t('melon.tl_label', '訳')}</summary><div class="tw-tl-content">${this._escHtml(p.sampleTextTl)}</div></details>` : ''}
            </div>
        </div>` : ''}

        <div class="melon-detail-section melon-detail-actions">
            <h3 class="melon-section-title">${I18n.t('melon.action_group_purchase', '購入')}</h3>
            <button class="glass-btn" onclick="Melonbooks.addToCart('${p.id}')" style="background:${inCart ? 'var(--bg-secondary)' : 'var(--melon-accent)'};color:${inCart ? 'var(--text-secondary)' : '#fff'};">${inCart ? I18n.t('melon.in_cart', 'カートに追加済み') : I18n.t('melon.add_to_cart', 'カートに入れる')}</button>
            <button class="glass-btn" onclick="Melonbooks.shareToLine('${p.id}')" style="background:#06c755;color:#fff;">${I18n.t('melon.share_to_line', 'LINEで共有')}</button>
        </div>

        <div class="melon-detail-section melon-detail-actions">
            <h3 class="melon-section-title">${I18n.t('melon.action_group_manage', '管理')}</h3>
            <div class="melon-action-list">
                <button class="melon-action-row" onclick="Melonbooks.cycleStatus('${p.id}')"><span>${I18n.t('melon.change_status', '状態変更')}</span><span class="melon-action-chevron">›</span></button>
                <button class="melon-action-row" onclick="Melonbooks.bindToNextPlot('${p.id}')"><span>${I18n.t('melon.bind_next_plot', '次話に紐付け')}</span><span class="melon-action-chevron">›</span></button>
                <button class="melon-action-row" onclick="PixivNovel.createFromProduct('${p.id}')"><span>${linkedNovel ? I18n.t('melon.view_pixiv_serial', 'Pixiv連載を見る') : I18n.t('melon.create_pixiv_novel', 'Pixivで小説化')}</span><span class="melon-action-chevron">›</span></button>
                <button class="melon-action-row danger" onclick="Melonbooks.deleteProduct('${p.id}')"><span>${I18n.t('melon.delete_product', '削除')}</span><span class="melon-action-chevron">›</span></button>
            </div>
        </div>

        ${sameCircle.length > 0 ? `
        <div class="melon-detail-section">
            <h3 class="melon-section-title">${I18n.t('melon.detail_section_same_circle', '同じサークルの作品')}</h3>
            <div class="melon-product-grid">${sameCircle.map(sp => this._renderProductCard(sp)).join('')}</div>
        </div>` : ''}`;

        this._loadGeneratedCovers(content);
    },

    // ===== サークルページ =====
    openCircle(id) {
        this.currentCircleId = id;
        Navigation.goTo('melonbooks-circle');
    },

    renderCirclePage() {
        const m = this._ensureData();
        const c = (m.circles || []).find(x => x.id === this.currentCircleId);
        if (!c) { Navigation.goTo('melonbooks'); return; }

        const titleEl = document.getElementById('melonCircleTitle');
        if (titleEl) titleEl.textContent = c.name;

        const content = document.getElementById('melonCircleContent');
        if (!content) return;

        const products = (m.products || []).filter(p => p.circleId === c.id).reverse();
        const tags = (c.tags || []).map(t => `<span class="melon-tag">${this._escHtml(t)}</span>`).join('');
        const isFollowed = (m.followedCircleIds || []).includes(c.id);

        content.innerHTML = `
        <div class="melon-circle-header-card">
            <div class="melon-circle-avatar-lg" style="background:${c.avatarColor || '#e8530e'}">${this._escHtml(c.avatarLetter || c.name.charAt(0))}</div>
            <div class="melon-circle-header-info">
                <h2 class="melon-circle-header-name">${this._escHtml(c.name)}</h2>
                <div class="melon-circle-header-author">${this._escHtml(c.author || '')}</div>
                ${c.twitterHandle ? `<div class="melon-circle-header-author">${this._escHtml(c.twitterHandle)}</div>` : ''}
                <div class="melon-circle-header-tags">${tags}</div>
                <button class="melon-follow-btn ${isFollowed ? 'following' : ''}" onclick="event.stopPropagation();Melonbooks.toggleFollow('${c.id}')">
                    ${isFollowed ? I18n.t('melon.circle_follow_on', '★ フォロー中') : I18n.t('melon.circle_follow_off', '☆ フォローする')}
                </button>
            </div>
        </div>
        ${c.description ? `<div class="melon-circle-desc">${this._escHtml(c.description).replace(/\n/g, '<br>')}
${c.descriptionTl ? `<details class="tw-tl-block" style="margin-top:6px;"><summary class="tw-tl-btn">${I18n.t('melon.tl_label', '訳')}</summary><div class="tw-tl-content">${this._escHtml(c.descriptionTl)}</div></details>` : ''}
</div>` : ''}
        <h3 class="melon-section-title" style="margin-top:16px;">${I18n.t('melon.circle_works_header', { n: products.length })}</h3>
        ${products.length > 0
            ? `<div class="melon-product-grid">${products.map(p => this._renderProductCard(p)).join('')}</div>`
            : `<div class="melon-empty"><div class="empty-state-text">${I18n.t('melon.empty_no_circle_works', 'まだ作品がありません')}</div></div>`}`;
    },

    // ===== イベントページ =====
    openEvent(id) {
        this.currentEventId = id;
        Navigation.goTo('melonbooks-event');
    },

    renderEventPage() {
        const m = this._ensureData();
        const ev = (m.events || []).find(x => x.id === this.currentEventId);
        if (!ev) { Navigation.goTo('melonbooks'); return; }

        const titleEl = document.getElementById('melonEventTitle');
        if (titleEl) titleEl.textContent = ev.name;

        const content = document.getElementById('melonEventContent');
        if (!content) return;

        const circles = (ev.circleIds || []).map(cid => this._getCircle(cid)).filter(Boolean);
        const eventProducts = (m.products || []).filter(p => p.eventId === ev.id).reverse();
        const typeLabel = this._EVENT_TYPES[ev.type] || ev.type;
        const phase = ev.phase || 'announced';
        const phaseLabel = this._EVENT_PHASE_LABELS[phase] || phase;
        const phaseColor = this._EVENT_PHASE_COLORS[phase] || '#6c757d';
        const phaseIdx = this._EVENT_PHASE_ORDER.indexOf(phase);
        const phaseControls = phase === 'closed'
            ? `<div class="melon-event-phase-done">${I18n.t('melon.event_phase_done_msg', 'この即売会は終了しました')}</div>`
            : `<div class="melon-event-phase-actions">
                ${ev.phasePlotId === '__next__'
                    ? `<div class="melon-event-phase-pending">${I18n.t('melon.event_phase_pending_next_plot', '次の剧情更新で档期が進みます')}</div>`
                    : `<button class="melon-event-phase-btn primary" onclick="Melonbooks.bindEventToNextPlot('${ev.id}')">${I18n.t('melon.event_phase_btn_next_plot', '次の剧情更新で進める')}</button>`}
                <button class="melon-event-phase-btn" onclick="Melonbooks.cycleEventPhase('${ev.id}')">${I18n.t('melon.event_phase_btn_cycle', '手动で1段進める')}</button>
               </div>`;

        content.innerHTML = `
        <div class="melon-event-header-card">
            <div class="melon-event-header-badges">
                <span class="melon-event-type-badge">${this._escHtml(typeLabel)}</span>
                <span class="melon-event-phase-badge" style="background:${phaseColor}">${this._escHtml(phaseLabel)}</span>
            </div>
            <h2 class="melon-event-header-name">${this._escHtml(ev.name)}</h2>
            <div class="melon-event-header-meta">
                <div><span class="melon-meta-k">${I18n.t('melon.meta_schedule', '日程')}</span>${this._escHtml(ev.date || I18n.t('melon.date_tba', '日程未定'))}</div>
                <div><span class="melon-meta-k">${I18n.t('melon.meta_venue', '会場')}</span>${this._escHtml(ev.venue || I18n.t('melon.venue_tba', '会場未定'))}</div>
            </div>
            ${ev.description ? `<div class="melon-event-desc">${this._escHtml(ev.description).replace(/\n/g, '<br>')}</div>` : ''}
        </div>

        <div class="melon-event-phase-card">
            <div class="melon-event-phase-track">
                ${this._EVENT_PHASE_ORDER.map((ph, i) => `<span class="melon-phase-dot${i <= phaseIdx ? ' done' : ''}${i === phaseIdx ? ' current' : ''}">${this._EVENT_PHASE_LABELS[ph]}</span>`).join('')}
            </div>
            ${phaseControls}
            <div class="melon-event-phase-hint">${I18n.t('melon.event_phase_gate_hint', '展会闸门：論壇・推特は即売会が「開催間近〜終了直後」の時だけ展会を話題にします')}</div>
        </div>

        <h3 class="melon-section-title">${I18n.t('melon.event_circles_header', { n: circles.length })}</h3>
        ${circles.length > 0 ? circles.map(c => `
            <div class="melon-circle-item" onclick="Melonbooks.openCircle('${c.id}')">
                <div class="melon-circle-avatar" style="background:${c.avatarColor || '#e8530e'}">${this._escHtml(c.avatarLetter || c.name.charAt(0))}</div>
                <div class="melon-circle-info">
                    <div class="melon-circle-name">${this._escHtml(c.name)}</div>
                    <div class="melon-circle-author">${this._escHtml(c.author || '')}</div>
                </div>
            </div>`).join('') : `<div class="melon-empty"><div class="empty-state-text">${I18n.t('melon.empty_no_event_circles', '参加サークル情報なし')}</div></div>`}

        ${eventProducts.length > 0 ? `
        <h3 class="melon-section-title" style="margin-top:16px;">${I18n.t('melon.event_newbooks_header', { n: eventProducts.length })}</h3>
        <div class="melon-product-grid">${eventProducts.map(p => this._renderProductCard(p)).join('')}</div>` : ''}`;
    },

    // ===== お気に入り =====
    toggleFavorite(productId) {
        const m = this._ensureData();
        const idx = m.favorites.indexOf(productId);
        if (idx >= 0) {
            m.favorites.splice(idx, 1);
            Utils.showToast(I18n.t('t.melon_fav_removed', 'お気に入りから削除しました'));
        } else {
            m.favorites.push(productId);
            Utils.showToast(I18n.t('t.melon_fav_added', '♥ お気に入りに追加しました'));
        }
        Utils.saveData();
        // re-render detail if on detail page
        if (AppState.currentScreen === 'melonbooks-detail') this.renderProductDetail();
    },

    // ===== サークルフォロー =====
    toggleFollow(circleId) {
        const m = this._ensureData();
        const idx = (m.followedCircleIds || []).indexOf(circleId);
        if (idx >= 0) {
            m.followedCircleIds.splice(idx, 1);
            Utils.showToast(I18n.t('t.melon_unfollowed', 'フォロー解除しました'));
        } else {
            m.followedCircleIds.push(circleId);
            Utils.showToast(I18n.t('t.melon_followed', '★ フォローしました'));
        }
        Utils.saveData();
        if (AppState.currentScreen === 'melonbooks-circle') this.renderCirclePage();
    },

    // ===== 生成メニュー =====
    showGenerateMenu() {
        const m = this._ensureData();
        const hasCircles = m.circles.length > 0;
        const hasProducts = m.products.length > 0;

        const html = `
        <div class="melon-modal-overlay" id="melonGenerateModal" onclick="if(event.target===this)Melonbooks.closeGenerateModal()">
            <div class="melon-modal">
                <div class="melon-modal-title">${I18n.t('melon.gen_menu_title', '生成メニュー')}</div>
                <div class="melon-modal-buttons">
                    <button class="glass-btn melon-gen-btn" onclick="Melonbooks._doGenerate('circles')">
                        <span class="melon-gen-icon">${this._SVG.palette}</span> ${I18n.t('melon.gen_circles_label', 'サークル生成')}
                        <small>${I18n.t('melon.gen_circles_desc', '同人サークルを自動生成')}</small>
                    </button>
                    <button class="glass-btn melon-gen-btn" onclick="Melonbooks._doGenerate('products')" ${!hasCircles ? `disabled title="${I18n.t('melon.gen_need_circles_first', '先にサークルを生成してください')}"` : ''}>
                        <span class="melon-gen-icon">${this._SVG.book}</span> ${I18n.t('melon.gen_products_label', '新刊生成')}
                        <small>${I18n.t('melon.gen_products_desc', '同人誌を自動生成')}</small>
                    </button>
                    <button class="glass-btn melon-gen-btn" onclick="Melonbooks._doGenerate('event')" ${!hasCircles ? `disabled title="${I18n.t('melon.gen_need_circles_first', '先にサークルを生成してください')}"` : ''}>
                        <span class="melon-gen-icon">${this._SVG.event}</span> ${I18n.t('melon.gen_event_label', '即売会生成')}
                        <small>${I18n.t('melon.gen_event_desc', 'コミケ・オンリーイベント')}</small>
                    </button>
                    <button class="glass-btn melon-gen-btn" onclick="Melonbooks._doGenerate('rankings')" ${!hasProducts ? `disabled title="${I18n.t('melon.gen_need_products_first', '先に商品を生成してください')}"` : ''}>
                        <span class="melon-gen-icon">${this._SVG.chart}</span> ${I18n.t('melon.gen_rankings_label', 'ランキング生成')}
                        <small>${I18n.t('melon.gen_rankings_desc', '週間売上ランキング')}</small>
                    </button>
                    <button class="glass-btn melon-gen-btn" onclick="Melonbooks._doGenerate('feature')" ${!hasProducts ? `disabled title="${I18n.t('melon.gen_need_products_first', '先に商品を生成してください')}"` : ''}>
                        <span class="melon-gen-icon">${this._SVG.list}</span> ${I18n.t('melon.gen_feature_label', '特集生成')}
                        <small>${I18n.t('melon.gen_feature_desc', 'CPセレクション・ジャンル特集')}</small>
                    </button>
                </div>
                <button class="glass-btn melon-modal-close" onclick="Melonbooks.closeGenerateModal()">${I18n.t('melon.gen_menu_close', '閉じる')}</button>
            </div>
        </div>`;
        document.body.insertAdjacentHTML('beforeend', html);
    },

    closeGenerateModal() {
        document.getElementById('melonGenerateModal')?.remove();
    },

    async _doGenerate(type) {
        this.closeGenerateModal();
        if (this._isGenerating) return;  // 并发锁：生成中忽略重复触发、防数据双写
        this._isGenerating = true;
        try {
            switch (type) {
                case 'circles': await this._generateCircles(); break;
                case 'products': await this._generateProducts(); break;
                case 'event': await this._generateEvent(); break;
                case 'rankings': await this._generateRankings(); break;
                case 'feature': await this._generateFeature(); break;
            }
        } catch (e) {
            console.error('[Melonbooks] Generation error:', e);
            Utils.showToast(I18n.t('t.melon_gen_error', '生成エラー: ') + e.message, 4000);
        } finally {
            this._isGenerating = false;
        }
    },

    // ===== 生成共用ヘルパー（v2.301.0）=====
    // 世界観：掲示板向けの規則・NPC への議論指示を含まない中立口径（WorldContext.get の opts.audience。雑誌と同じもの）
    _worldContext() {
        if (typeof Forum !== 'undefined' && Forum.getWorldContext) return Forum.getWorldContext({ audience: 'magazine' });
        return (AppState.data.broadcast && AppState.data.broadcast.worldSetting) || '';
    },
    // サークルが主に出しているもの（circle.medium）。旧データには無い＝不明として扱う
    _CIRCLE_MEDIA: ['manga', 'novel', 'music', 'mixed'],
    _CIRCLE_MEDIUM_JA: { manga: '漫画', novel: '小説', music: '音楽', mixed: '複数ジャンル' },
    // AI prompt 用：写死日文（_STATUS_LABELS は界面言語に追従するので prompt には使わない）
    _STATUS_JA: { upcoming: '告知', preorder: '予約受付中', on_sale: '販売中', mail_order: '通販中', sold_out: '完売' },
    // 新刊・即売会新刊で共用する「捏造しない」一文（三箇所に分かれていた言い方を1つにまとめたもの）
    _DOUJIN_FACT_RULE: 'キャラクターとCPは作品設定にあるものだけを使い、未公開の設定を既知の事実として扱わないこと。同人誌の中の場面は二次創作であり、原作で実際に起きた出来事として書かないこと',

    _str(v) { return (v === null || v === undefined) ? '' : String(v).trim(); },
    _clip(v, n) {
        const s = this._str(v).replace(/\s+/g, ' ');
        return s.length > n ? s.slice(0, n) + '…' : s;
    },
    // 商品の「キャラクター」欄：文字列の配列・最大5件（配列でなければ空）
    _parseChars(v) {
        if (!Array.isArray(v)) return [];
        const out = [];
        v.forEach(x => { const n = this._str(x); if (n && !out.includes(n)) out.push(n); });
        return out.slice(0, 5);
    },
    // 表紙に描く人物：商品のキャラクター欄。無い商品（旧データ・Pixiv からの書籍化）は、CP が設定されていればその二人
    _coverChars(p) {
        const own = this._parseChars(p && p.characters);
        if (own.length) return own;
        const cp = (typeof Broadcast !== 'undefined' && Broadcast.getCP) ? Broadcast.getCP() : null;
        return (cp && cp.hasCP) ? [cp.cpCharA, cp.cpCharB] : [];
    },
    _normHandle(h) { return this._str(h).replace(/^[@＠]/, '').toLowerCase(); },
    // 価格を「¥数字」の文字列に揃える（モデルが数字や ¥ 無しで返しても、カートの計算が壊れないように）
    _normPrice(v, fallback) {
        const digits = this._str(v).replace(/[０-９]/g, d => String.fromCharCode(d.charCodeAt(0) - 0xFEE0)).replace(/[^\d]/g, '');
        const n = parseInt(digits, 10);
        return n > 0 ? `¥${n}` : (fallback || '¥500');
    },
    // モデルが書いたサークル名 → 登録済みサークル。完全一致を優先し、末尾に括弧書き（ペンネーム等）を付けて返した場合だけ外して再照合
    _findCircleByName(name, pool) {
        const list = pool || this._ensureData().circles || [];
        const raw = this._str(name);
        if (!raw) return null;
        const exact = list.find(c => this._str(c.name) === raw);
        if (exact) return exact;
        const bare = raw.replace(/\s*[（(][^（()）]*[)）]\s*$/, '').trim();
        return (bare && bare !== raw) ? (list.find(c => this._str(c.name) === bare) || null) : null;
    },
    // 提示词用のサークル1行。opts.desc = 紹介文を載せる（80字まで）／opts.works = 既刊を載せる（直近3点）
    _circleLine(c, opts) {
        const o = opts || {};
        const m = this._ensureData();
        const parts = [`サークル名: ${c.name}`];
        if (c.author) parts.push(`作者: ${c.author}`);
        if (c.medium && this._CIRCLE_MEDIUM_JA[c.medium]) parts.push(`主な頒布物: ${this._CIRCLE_MEDIUM_JA[c.medium]}`);
        if ((c.tags || []).length) parts.push(`タグ: ${(c.tags || []).join(', ')}`);
        if (o.desc && c.description) parts.push(`紹介: ${this._clip(c.description, 80)}`);
        if (o.works) {
            const past = (m.products || []).filter(p => p.circleId === c.id);
            parts.push(past.length > 0
                ? `既刊${past.length}点: ${past.slice(-3).map(p => `「${p.title}」(${this._PRODUCT_TYPES_JA[p.type] || p.type})`).join('、')}`
                : '既刊なし');
        }
        return `- ${parts.join(' ／ ')}`;
    },

    // ----- SNS（Twitter）の同人作家との紐付け -----
    _SNS_CREATOR_TYPES: { doujin_artist: 'art', fanart_share: 'art', doujin_writer: 'text' },
    _fanFriends() {
        const t = AppState.data.twitterData;
        return (t && Array.isArray(t.fanFriends)) ? t.fanFriends : [];
    },
    // そのハンドルの人が主宰するサークル（無ければ null）
    _circleOfHandle(handle) {
        const h = this._normHandle(handle);
        if (!h) return null;
        return (this._ensureData().circles || []).find(c => c.twitterHandle && this._normHandle(c.twitterHandle) === h) || null;
    },
    // フォロー中の同人作家のうち、まだサークルを持っていない人
    _snsCreatorsWithoutCircle() {
        return this._fanFriends().filter(f => f && this._SNS_CREATOR_TYPES[f.type] && this._normHandle(f.handle) && !this._circleOfHandle(f.handle));
    },
    // Pixiv 連載の作者（Twitter の書き手 NPC）が主宰するサークル。無ければ null
    _circleForNovel(novel) {
        if (!novel || !novel.author_npc_id) return null;
        const fan = this._fanFriends().find(f => f && f.id === novel.author_npc_id);
        if (!fan) return null;
        const m = this._ensureData();
        return (fan.melonbooksCircleId && (m.circles || []).find(c => c.id === fan.melonbooksCircleId)) || this._circleOfHandle(fan.handle);
    },
    // 書籍化候補：3話以上あり、いま店にある商品とまだ結び付いていない連載
    _bookCandidates() {
        const m = this._ensureData();
        const pixivData = AppState.data.pixivData;
        const novels = (pixivData && Array.isArray(pixivData.novels)) ? pixivData.novels : [];
        const linked = new Set((m.products || []).map(p => p.pixivNovelId).filter(Boolean));
        return novels.filter(n => n && n.chapters && n.chapters.length >= 3
            && !linked.has(n.id)
            && !(n.melonbooksProductId && (m.products || []).some(p => p.id === n.melonbooksProductId)));
    },

    // ===== AI生成: サークル =====
    async _generateCircles() {
        Utils.showToast(I18n.t('t.melon_circle_generating', 'サークル生成中...'));
        const worldContext = this._worldContext();
        const m = this._ensureData();
        const existingCircles = (m.circles || []).map(c => c.name).join('、');

        // SNS で活動している同人作家（フォロー中・サークル未所持）。一人も居なければ、この節も twitterHandle 欄も出さない
        const creators = this._snsCreatorsWithoutCircle();
        const snsSection = creators.length > 0 ? `
## SNSで活動している同人作家
${creators.map(f => {
            const bits = [`${f.name || ''}（${f.handle}）${this._SNS_CREATOR_TYPES[f.type] === 'art' ? '絵' : '文'}`];
            if (f.bio) bits.push(`自己紹介: ${this._clip(f.bio, 60)}`);
            if (Array.isArray(f.contentTags) && f.contentTags.length) bits.push(`傾向: ${f.contentTags.join(', ')}`);
            return `- ${bits.join(' ／ ')}`;
        }).join('\n')}
この人たちはすでにSNSで二次創作を発表している。今回のサークルのうちいくつかは、この中の人が主宰していてよい（全員を使う必要はなく、全サークルが新しい顔ぶれでもよい）。主宰にした場合は author にその人の名前を、twitterHandle にその人のハンドルをそのまま書き、絵を描く人なら medium は manga、文章を書く人なら novel にすること。一人が主宰するサークルは1つだけ。
` : '';
        const handleField = creators.length > 0 ? `
    "twitterHandle": "上の同人作家が主宰する場合はその人のハンドル。それ以外は null",` : '';

        const systemPrompt = `あなたは同人誌即売会の世界をシミュレートするAIです。
以下の作品世界に対して、同人サークルの情報を生成してください。

## 作品世界の情報
${worldContext || '（世界観未設定 — キャラクター名・CP・ストーリーイベントを捏造しないこと。一般的な同人サークルとして生成すること）'}
${Utils.PROMPTS.infoAccessRule('doujin')}
${snsSection}
## 既存サークル（重複禁止）
${existingCircles || '（なし）'}

## 出力形式（厳守）
以下のJSON配列のみを出力すること。説明文やマークダウンは一切不要。
[
  {
    "name": "サークル名（日本語）",
    "author": "ペンネーム（日本語）",
    "medium": "manga|novel|music|mixed（このサークルが主に出しているもの）",${handleField}
    "tags": ["ジャンルタグ1", "タグ2", "タグ3"],
    "description": "サークル紹介文（日本語）",
    "descriptionTl": "descriptionの中国語（簡体字）翻訳"
  }
]

## ルール
- 3〜5サークル生成すること
- サークルはそれぞれ別の人が運営している。名前の付け方、紹介文の長さと口調がサークル同士で似通わないようにすること
- タグは作品世界のキャラ名・CP名・ジャンルを反映すること
- 紹介文は本物のサークルカットのような雰囲気で
- 既存サークルと名前が重複しないこと`;

        const messages = [{ role: 'user', content: '同人サークル情報を生成してください。' }];
        const response = await Utils.callChatAPI(messages, systemPrompt);

        let parsed;
        try {
            const jsonMatch = response.match(/\[[\s\S]*\]/);
            parsed = JSON.parse(jsonMatch ? jsonMatch[0] : response);
        } catch (e) {
            throw new Error('サークルデータの解析に失敗しました');
        }

        if (!Array.isArray(parsed) || parsed.length === 0) {
            throw new Error('サークルが生成されませんでした');
        }

        const byHandle = {};
        creators.forEach(f => { byHandle[this._normHandle(f.handle)] = f; });
        let count = 0;
        parsed.forEach(c => {
            if (!c || typeof c !== 'object') return;
            const name = this._str(c.name) || 'unnamed';
            // 同名サークルは作らない（新刊はサークル名で紐付けるので、同名の2つ目には永遠に本が付かない）
            if ((m.circles || []).some(x => this._str(x.name) === name)) return;

            const circle = {
                id: Utils.generateId(),
                name,
                author: this._str(c.author),
                avatarLetter: name.charAt(0),
                avatarColor: this._AVATAR_COLORS[Math.floor(Math.random() * this._AVATAR_COLORS.length)],
                tags: Array.isArray(c.tags) ? c.tags.slice(0, 5) : [],
                description: this._str(c.description),
                descriptionTl: this._str(c.descriptionTl) || null,
                createdAt: Date.now()
            };
            if (this._CIRCLE_MEDIA.includes(c.medium)) circle.medium = c.medium;

            // SNS の同人作家が主宰：名簿と照合できた時だけ紐付ける（一人につき1サークル）
            const key = this._normHandle(c.twitterHandle);
            const fan = key ? byHandle[key] : null;
            if (fan) {
                delete byHandle[key];
                circle.twitterHandle = fan.handle;
                if (fan.name) circle.author = fan.name;
                if (!circle.medium) circle.medium = this._SNS_CREATOR_TYPES[fan.type] === 'art' ? 'manga' : 'novel';
                fan.melonbooksCircleId = circle.id;
            }
            m.circles.push(circle);
            count++;
        });

        if (count === 0) {
            throw new Error('サークルが生成されませんでした');
        }

        Utils.saveData();
        Utils.showToast(I18n.t('t.melon_circle_done', { n: count }));
        this.switchTab('circle', true);
    },

    // ===== AI生成: 商品 =====
    async _generateProducts() {
        Utils.showToast(I18n.t('t.melon_newbook_generating', '新刊生成中...'));
        const worldContext = this._worldContext();
        const m = this._ensureData();
        const circleList = (m.circles || []).map(c => this._circleLine(c, { desc: true, works: true })).join('\n');
        const existingTitles = (m.products || []).map(p => p.title).join('、');

        // Pixiv連載の書籍化候補（番号で指し返してもらう。タイトルの文字列照合はしない）
        const candidates = this._bookCandidates();
        const stripTags = s => this._str(s).replace(/<[^>]*>/g, '');
        const pixivContext = candidates.length > 0 ? `
## Pixiv連載情報（書籍化候補）
${candidates.map((n, i) => {
            const own = this._circleForNovel(n);
            return `- N${i + 1}「${stripTags(n.title)}」${n.chapters.length}話、タグ: ${(n.tags || []).join(', ')}${own ? `、作者のサークル: ${own.name}` : ''}`;
        }).join('\n')}
` : '';
        const pixivField = candidates.length > 0 ? `,
    "pixivRef": "書籍化版の場合だけ候補の番号（N1 など）。それ以外は null"` : '';
        const pixivRule = candidates.length > 0 ? `
- Pixiv連載情報のうち1作品だけを書籍化版（type:novel）として出してもよい。その商品は pixivRef に候補の番号を書き、元の連載と同じ作品だと分かるタイトルにすること。作者のサークルが書かれていればそのサークルから出すこと` : '';
        // 近期动向：メロンブックス自身が出した動向（前回の新刊入荷など）は戻さない
        const eventContext = Utils.getEventContextPrompt(3, { excludeSource: 'melonbooks' });

        const systemPrompt = `あなたは同人ショップ「メロンブックス」の商品リスティングをシミュレートするAIです。
以下の作品世界とサークル情報に基づいて、同人誌の商品情報を生成してください。

## 作品世界の情報
${worldContext || '（世界観未設定 — キャラクター名・CP・ストーリーイベントを捏造しないこと）'}
${Utils.PROMPTS.infoAccessRule('doujin')}
${eventContext}
${pixivContext}
## 登録済みサークル
${circleList || '（サークル未登録）'}

## 既存商品タイトル（重複禁止）
${existingTitles || '（なし）'}

## 出力形式（厳守）
以下のJSON配列のみを出力すること。
[
  {
    "circleName": "登録済みサークルのサークル名（名前の部分だけをそのまま）",
    "title": "同人誌タイトル（日本語）",
    "type": "novel|manga|music|anthology",
    "price": "¥XXX",
    "pageCount": 数字,
    "size": "A5|B5",
    "rating": "all|R18",
    "tags": ["タグ1", "タグ2"],
    "characters": ["この本の中心になるキャラクター名（作品設定にある名前そのまま）"],
    "sampleText": "あらすじ（日本語、150字以内）",
    "sampleTextTl": "sampleTextの中国語（簡体字）翻訳"${pixivField}
  }
]

## ルール
- 3〜5商品を生成すること
- 各商品は必ず登録済みサークルのいずれかに紐づけること。既刊の少ないサークルからも出ること
- type はそのサークルが主に出しているものと既刊に沿うこと
- タイトルは同人誌即売会で実在しそうな日本語タイトルにすること
- 価格は ¥300〜¥2000 の範囲にすること
- あらすじは同人誌の裏表紙に書かれるような雰囲気で。同じ回の商品同士で、タイトルの付け方、あらすじの長さと語り口が似通わないようにすること${pixivRule}
- 既存商品タイトルと重複しないこと
- ${this._DOUJIN_FACT_RULE}`;

        const messages = [{ role: 'user', content: '新刊情報を生成してください。' }];
        const response = await Utils.callChatAPI(messages, systemPrompt);

        let parsed;
        try {
            const jsonMatch = response.match(/\[[\s\S]*\]/);
            parsed = JSON.parse(jsonMatch ? jsonMatch[0] : response);
        } catch (e) {
            throw new Error('商品データの解析に失敗しました');
        }

        if (!Array.isArray(parsed) || parsed.length === 0) {
            throw new Error('商品が生成されませんでした');
        }

        const added = [];
        let bookUsed = false;
        parsed.forEach(p => {
            if (!p || typeof p !== 'object') return;
            let circle = this._findCircleByName(p.circleName);

            // 書籍化版：番号が候補に当たる最初の1冊だけ。連載と商品を双方向に結ぶ
            let novel = null;
            const refMatch = this._str(p.pixivRef).match(/^N?(\d+)$/i);
            if (refMatch && !bookUsed) {
                novel = candidates[parseInt(refMatch[1], 10) - 1] || null;
                if (novel) circle = this._circleForNovel(novel) || circle;
            }
            if (!circle) return; // サークルが見つからない場合はスキップ

            const product = {
                id: Utils.generateId(),
                circleId: circle.id,
                title: this._str(p.title) || 'untitled',
                type: novel ? 'novel' : (this._GENERATABLE_TYPES.includes(p.type) ? p.type : 'novel'),
                price: this._normPrice(p.price),
                pageCount: parseInt(p.pageCount) || null,
                size: this._str(p.size) || 'A5',
                rating: p.rating === 'R18' ? 'R18' : 'all',
                tags: Array.isArray(p.tags) ? p.tags.slice(0, 5) : [],
                characters: this._parseChars(p.characters),
                sampleText: this._str(p.sampleText),
                sampleTextTl: this._str(p.sampleTextTl) || null,
                isNew: true,
                status: 'on_sale',
                statusPlotId: null,
                eventId: null,
                pixivNovelId: novel ? novel.id : null,
                createdAt: Date.now()
            };
            if (novel) { novel.melonbooksProductId = product.id; bookUsed = true; }
            m.products.push(product);
            added.push(product);
        });
        const count = added.length;

        Utils.saveData();

        // イベント発射（書名は実際に棚に並んだものから取る）
        if (count > 0 && typeof Utils !== 'undefined' && Utils.emitEvent) {
            const titles = added.slice(0, 3).map(p => p.title).join('、');
            Utils.emitEvent('doujin_published', 'melonbooks', { title: `新刊${count}冊入荷`, summary: titles });
        }

        if (count === 0) {
            Utils.showToast(I18n.t('t.melon_product_no_match', 'サークル名の一致に失敗し、商品を生成できませんでした'));
            return;
        }

        Utils.showToast(I18n.t('t.melon_product_done', { n: count }));
        this.switchTab('new', true);

        // 非同期で表紙画像を生成（renderの後に実行）
        this._generateProductCovers(added);
    },

    // ===== AI生成: イベント =====
    async _generateEvent() {
        const worldContext = this._worldContext();
        Utils.showToast(I18n.t('t.melon_event_generating', 'イベント生成中...'));
        const m = this._ensureData();
        const circleList = (m.circles || []).map(c => this._circleLine(c)).join('\n');
        const existingEvents = (m.events || []).map(e => `- 「${e.name}」（${this._EVENT_TYPES_JA[e.type] || e.type || ''}${e.date ? '・' + e.date : ''}）`).join('\n');

        const systemPrompt = `あなたは同人即売会の運営をシミュレートするAIです。
以下の作品世界に対して、同人即売会イベントを1つ生成してください。

## 作品世界の情報
${worldContext || '（世界観未設定 — キャラクター名・CP・ストーリーイベントを捏造しないこと）'}
${Utils.PROMPTS.infoAccessRule('doujin')}

## 登録済みサークル
${circleList || '（なし）'}

## 既存イベント（重複禁止）
${existingEvents || '（なし）'}

## 出力形式（厳守）
以下のJSONオブジェクトのみを出力すること。
{
  "name": "イベント名（日本語）",
  "type": "comike|only|online",
  "date": "開催日",
  "venue": "会場名",
  "description": "イベント概要（100〜200字、日本語、告知文の雰囲気で）",
  "participatingCircles": ["登録済みサークルのサークル名（名前の部分だけをそのまま）"]
}

## ルール
- コミケ・オンリー・オンラインのいずれか
- オンリーの場合、作品世界のジャンル名やCPを冠すること
- これは開催の第一報で、開催はまだ先である。開催日は既存イベントの日程と矛盾しないこと
- 参加サークルは登録済みサークルから2〜5つ選ぶこと（全員でなくてよい）
- 告知文はTwitterやpixivの告知に載るようなリアルなトーンで
- 既存イベントと名前が重複しないこと`;

        const messages = [{ role: 'user', content: '即売会イベントを生成してください。' }];
        const response = await Utils.callChatAPI(messages, systemPrompt);

        let parsed;
        try {
            const jsonMatch = response.match(/\{[\s\S]*\}/);
            parsed = JSON.parse(jsonMatch ? jsonMatch[0] : response);
        } catch (e) {
            throw new Error('イベントデータの解析に失敗しました');
        }
        if (!parsed || typeof parsed !== 'object') throw new Error('イベントデータの解析に失敗しました');

        // 参加サークルのIDを解決（配列でなければ空扱い・重複は1つに）
        const circleIds = [];
        (Array.isArray(parsed.participatingCircles) ? parsed.participatingCircles : []).forEach(name => {
            const c = this._findCircleByName(name);
            if (c && !circleIds.includes(c.id)) circleIds.push(c.id);
        });

        const event = {
            id: Utils.generateId(),
            name: this._str(parsed.name) || 'イベント',
            type: ['comike', 'only', 'online'].includes(parsed.type) ? parsed.type : 'other',
            date: this._str(parsed.date),
            venue: this._str(parsed.venue),
            description: this._str(parsed.description),
            circleIds,
            isUpcoming: true,
            phase: 'announced',
            phasePlotId: null,
            closedAtPlotCount: null,
            createdAt: Date.now()
        };
        m.events.push(event);
        Utils.saveData();

        // doujin_event は即売会が preopen に進んだ時に _advanceEventPhase 内で発射する。
        // 生成時は phase='announced'（闸门閉）なので、ここでは発射しない（事件流と闸门を同期）。

        this.openEvent(event.id);

        // 参加サークルを1つも特定できなかった時は、新刊を作らずにそう伝える（「新刊を生成中...」で止まったままにしない）
        if (circleIds.length === 0) {
            Utils.showToast(I18n.t('t.melon_event_done_no_circles', '✓ イベント生成完了（参加サークルを特定できなかったため、新刊は生成していません）'), 4000);
            return;
        }
        Utils.showToast(I18n.t('t.melon_event_done', '✓ イベント生成完了 — 新刊を生成中...'));

        // 即売会参加サークルの新刊を自動生成
        try {
            await this._generateEventProducts(event.id, circleIds);
        } catch (e) {
            console.error('[Melonbooks] Event product generation error:', e);
            Utils.showToast(I18n.t('t.melon_gen_error', '生成エラー: ') + e.message, 4000);
        }
    },

    // ===== AI生成: 即売会限定新刊 =====
    async _generateEventProducts(eventId, circleIds) {
        const m = this._ensureData();
        const ev = (m.events || []).find(e => e.id === eventId);
        if (!ev) return;

        const worldContext = this._worldContext();
        const circles = circleIds.map(cid => this._getCircle(cid)).filter(Boolean);
        const circleInfo = circles.map(c => this._circleLine(c, { desc: true, works: true }));
        const existingTitles = (m.products || []).map(p => p.title).join('、');

        const systemPrompt = `あなたは同人即売会の新刊情報をシミュレートするAIです。
以下のイベントに参加するサークルの新刊を生成してください。

## イベント情報
名前: ${ev.name}
種類: ${this._EVENT_TYPES_JA[ev.type] || ev.type}
日程: ${ev.date || '未定'}
会場: ${ev.venue || '未定'}
概要: ${ev.description || '（なし）'}
現在は開催の告知が出た段階で、開催はまだ先。ここで生成する新刊は予約受付中の扱いになる。

## 作品世界
${worldContext || '（世界観未設定 — キャラクター名・CP・ストーリーイベントを捏造しないこと）'}
${Utils.PROMPTS.infoAccessRule('doujin')}

## 参加サークル
${circleInfo.join('\n')}

## 既存商品タイトル（重複禁止）
${existingTitles || '（なし）'}

## 出力形式（厳守）
以下のJSON配列のみを出力すること。各サークルにつき1冊の新刊を生成。
[
  {
    "circleName": "参加サークルのサークル名（名前の部分だけをそのまま）",
    "title": "新刊タイトル（日本語）",
    "type": "novel|manga|music|anthology",
    "price": "¥XXX",
    "pageCount": 数字,
    "size": "A5|B5",
    "rating": "all|R18",
    "tags": ["タグ1", "タグ2"],
    "characters": ["この本の中心になるキャラクター名（作品設定にある名前そのまま）"],
    "sampleText": "あらすじ（日本語、100字以内）",
    "sampleTextTl": "sampleTextの中国語（簡体字）翻訳"
  }
]

## ルール
- 各サークルのタグ・傾向・既刊に合った内容にすること。type はそのサークルが主に出しているものに沿うこと
- このイベントに合わせて出す新刊であること。作品やCPを冠したイベントならその主題に沿い、ジャンルを問わない総合イベントなら内容をイベント名に寄せる必要はない
- 価格は ¥300〜¥1500 の範囲にすること
- 既存商品タイトルと重複しないこと
- ${this._DOUJIN_FACT_RULE}`;

        const messages = [{ role: 'user', content: `${ev.name}の新刊情報を生成してください。` }];
        const response = await Utils.callChatAPI(messages, systemPrompt);

        // 生成を待つ間に即売会が削除されていたら、結果は捨てる（存在しない即売会に本をぶら下げない）
        if (!(m.events || []).some(e => e.id === eventId)) return;

        let parsed;
        try {
            const jsonMatch = response.match(/\[[\s\S]*\]/);
            parsed = JSON.parse(jsonMatch ? jsonMatch[0] : response);
        } catch (e) {
            Utils.showToast(I18n.t('t.melon_newbook_parse_failed', '新刊データの解析に失敗しました'));
            return;
        }

        if (!Array.isArray(parsed)) {
            Utils.showToast(I18n.t('t.melon_newbook_parse_failed', '新刊データの解析に失敗しました'));
            return;
        }

        // 今回の参加サークルの本だけ・1サークル1冊
        const added = [];
        const seen = new Set();
        parsed.forEach(p => {
            if (!p || typeof p !== 'object') return;
            const circle = this._findCircleByName(p.circleName, circles);
            if (!circle || seen.has(circle.id)) return;
            seen.add(circle.id);

            const product = {
                id: Utils.generateId(),
                circleId: circle.id,
                title: this._str(p.title) || 'untitled',
                type: this._GENERATABLE_TYPES.includes(p.type) ? p.type : 'novel',
                price: this._normPrice(p.price),
                pageCount: parseInt(p.pageCount) || null,
                size: this._str(p.size) || 'A5',
                rating: p.rating === 'R18' ? 'R18' : 'all',
                tags: Array.isArray(p.tags) ? p.tags.slice(0, 5) : [],
                characters: this._parseChars(p.characters),
                sampleText: this._str(p.sampleText),
                sampleTextTl: this._str(p.sampleTextTl) || null,
                isNew: true,
                status: 'preorder',
                statusPlotId: null,
                eventId: eventId,
                pixivNovelId: null,
                createdAt: Date.now()
            };
            m.products.push(product);
            added.push(product);
        });
        const count = added.length;

        if (count === 0) {
            Utils.showToast(I18n.t('t.melon_product_no_match', 'サークル名の一致に失敗し、商品を生成できませんでした'));
            return;
        }

        // 告知段階では「新刊入荷」の動向を出さない（まだ予約受付中）。開催中に進んだ時に _advanceEventPhase が発射する
        Utils.saveData();
        Utils.showToast(I18n.t('t.melon_event_newbooks_done', { n: count }));
        // refresh event page to show products
        if (AppState.currentScreen === 'melonbooks-event') this.renderEventPage();
        // 非同期で表紙画像を生成（通常の新刊生成と同じ流程、_generateProducts と同型）
        this._generateProductCovers(added);
    },

    // ===== AI生成: 特集 =====
    async _generateFeature() {
        Utils.showToast(I18n.t('t.melon_feature_generating', '特集生成中...'));
        const m = this._ensureData();
        const products = m.products || [];

        if (products.length < 3) {
            Utils.showToast(I18n.t('t.melon_feature_need_3', '特集生成には3商品以上必要です'));
            return;
        }

        // スタッフが推薦文を書けるよう、あらすじ・年齢区分・ページ数も渡す
        const productList = products.map(p => {
            const circle = this._getCircle(p.circleId);
            const bits = [
                `ID:${p.id}`,
                `「${p.title}」(${this._PRODUCT_TYPES_JA[p.type] || p.type}) by ${circle ? circle.name : '?'}`,
                p.rating === 'R18' ? 'R18' : '全年齢'
            ];
            if (p.pageCount) bits.push(`${p.pageCount}p`);
            bits.push(`タグ: ${(p.tags || []).join(',')}`);
            if (this._parseChars(p.characters).length) bits.push(`キャラクター: ${this._parseChars(p.characters).join('、')}`);
            if (p.sampleText) bits.push(`あらすじ: ${this._clip(p.sampleText, 80)}`);
            return bits.join(' | ');
        }).join('\n');

        const existingFeatures = (m.features || []).map(f => f.title).join('、');

        const systemPrompt = `あなたは同人ショップ「メロンブックス」の特集ページ担当スタッフです。
以下の商品リストから、テーマ別の特集ページを1つ作成してください。

## 商品リスト
${productList}

## 既存特集（重複禁止）
${existingFeatures || '（なし）'}

## 出力形式（厳守）
以下のJSONオブジェクトのみを出力すること。
{
  "title": "特集タイトル",
  "description": "特集紹介文（80〜150字、スタッフ目線の推薦文）",
  "selectedProducts": [
    {
      "productId": "商品ID",
      "comment": "スタッフコメント（30〜50字、推薦理由）"
    }
  ]
}

## ルール
- 3〜6商品を選んでテーマを統一すること
- コメントは書店スタッフPOPのような親しみやすいトーンで
- 紹介文とコメントは商品リストに書かれている内容をもとに書き、あらすじに無い中身を作らないこと
- 既存特集と被らないテーマにすること`;

        const messages = [{ role: 'user', content: '特集ページを生成してください。' }];
        const response = await Utils.callChatAPI(messages, systemPrompt);

        let parsed;
        try {
            const jsonMatch = response.match(/\{[\s\S]*\}/);
            parsed = JSON.parse(jsonMatch ? jsonMatch[0] : response);
        } catch (e) {
            throw new Error('特集データの解析に失敗しました');
        }

        // productId → comment マッピング（店にある商品だけ・重複は1つに）
        const comments = {};
        const productIds = [];
        (Array.isArray(parsed && parsed.selectedProducts) ? parsed.selectedProducts : []).forEach(sp => {
            const pid = sp && this._str(sp.productId).replace(/^ID:/i, '');
            if (pid && !productIds.includes(pid) && products.find(p => p.id === pid)) {
                productIds.push(pid);
                comments[pid] = this._str(sp.comment);
            }
        });
        // 1冊も特定できなかった特集は保存しない（中身の無い特集がバナー枠を取らないように）
        if (productIds.length === 0) {
            throw new Error('特集に載せる商品を特定できませんでした');
        }

        const feature = {
            id: Utils.generateId(),
            title: this._str(parsed.title) || '特集',
            description: this._str(parsed.description),
            productIds,
            comments,
            createdAt: Date.now()
        };
        m.features.push(feature);
        Utils.saveData();
        Utils.showToast(I18n.t('t.melon_feature_done', '✓ 特集生成完了'));
        this.openFeature(feature.id);
    },

    // ===== 特集ページ =====
    openFeature(id) {
        this.currentFeatureId = id;
        Navigation.goTo('melonbooks-feature');
    },

    renderFeaturePage() {
        const m = this._ensureData();
        const f = (m.features || []).find(x => x.id === this.currentFeatureId);
        if (!f) { Navigation.goTo('melonbooks'); return; }

        const titleEl = document.getElementById('melonFeatureTitle');
        if (titleEl) titleEl.textContent = f.title;

        const content = document.getElementById('melonFeatureContent');
        if (!content) return;

        const featureProducts = (f.productIds || []).map(pid => (m.products || []).find(p => p.id === pid)).filter(Boolean);

        content.innerHTML = `
        <div class="melon-feature-header">
            <span class="melon-feature-icon">${this._SVG.list}</span>
            <h2 class="melon-feature-title">${this._escHtml(f.title)}</h2>
            <p class="melon-feature-desc">${this._escHtml(f.description)}</p>
            <div class="melon-feature-meta">${this._timeAgo(f.createdAt)} · ${I18n.t('melon.feature_count_unit', { n: featureProducts.length })}</div>
        </div>

        ${featureProducts.map(p => {
            const circle = this._getCircle(p.circleId);
            const comment = (f.comments || {})[p.id] || '';
            return `
            <div class="melon-feature-item" onclick="Melonbooks.openProduct('${p.id}')">
                <div class="melon-feature-item-cover">${this._miniCover(p)}</div>
                <div class="melon-feature-item-info">
                    <div class="melon-feature-item-title">${this._escHtml(p.title)}</div>
                    <div class="melon-feature-item-circle">${this._escHtml(circle ? circle.name : '')}</div>
                    <div class="melon-feature-item-price">${this._escHtml(p.price || '')}</div>
                    ${comment ? `<div class="melon-feature-comment"><span class="melon-feature-comment-icon">${this._SVG.comment}</span>${this._escHtml(comment)}</div>` : ''}
                </div>
            </div>`;
        }).join('')}`;
        this._loadGeneratedCovers(content);
    },

    deleteFeature(id) {
        const m = this._ensureData();
        const target = (m.features || []).find(f => f.id === id);
        if (!confirm(I18n.t('melon.confirm_delete_feature', { title: target ? (target.title || '') : '' }))) return;
        m.features = (m.features || []).filter(f => f.id !== id);
        Utils.saveData();
        Utils.showToast(I18n.t('t.melon_feature_deleted', '特集を削除しました'));
        Navigation.goTo('melonbooks');
    },

    // ===== AI生成: ランキング =====
    async _generateRankings() {
        Utils.showToast(I18n.t('t.melon_ranking_generating', 'ランキング生成中...'));
        const m = this._ensureData();
        // まだ売っていない本（告知・予約受付中）は売上ランキングに入れない
        const products = (m.products || []).filter(p => p.status !== 'upcoming' && p.status !== 'preorder');

        if (products.length < 3) {
            Utils.showToast(I18n.t('t.melon_ranking_need_3', 'ランキング生成には3商品以上必要です'));
            return;
        }

        const productList = products.map(p => {
            const circle = this._getCircle(p.circleId);
            const bits = [
                `ID:${p.id}`,
                `「${p.title}」(${this._PRODUCT_TYPES_JA[p.type] || p.type}) by ${circle ? circle.name : '?'}`,
                `${p.price}`,
                this._STATUS_JA[p.status || 'on_sale'] || this._STATUS_JA.on_sale,
                `タグ: ${(p.tags || []).join(',')}`
            ];
            if (this._parseChars(p.characters).length) bits.push(`キャラクター: ${this._parseChars(p.characters).join('、')}`);
            if (p.sampleText) bits.push(`あらすじ: ${this._clip(p.sampleText, 60)}`);
            return bits.join(' | ');
        }).join('\n');

        // 前回のランキング（続きの週として作れるように、題と順位だけ渡す）
        const prev = (m.rankings || []).slice(-1)[0];
        const prevLines = prev ? (prev.items || []).map((it, i) => {
            const p = (m.products || []).find(x => x.id === it.productId);
            const title = p ? p.title : this._str(it.title);
            return title ? `${i + 1}位「${title}」` : null;
        }).filter(Boolean) : [];
        const prevSection = prevLines.length > 0 ? `
## 前回のランキング（${prev.title || '週間ランキング'}）
${prevLines.join('\n')}
` : '';
        const prevRule = prevLines.length > 0 ? `
- 前回のランキングの続きの週として作ること` : '';
        const maxItems = Math.min(10, products.length);
        const range = maxItems > 3 ? `3〜${maxItems}作品` : '3作品';

        const systemPrompt = `あなたは同人ショップ「メロンブックス」の週間ランキングを作成するAIです。
以下の商品リストから売上ランキングを作り、各商品に一行コメントを付けてください。

## 商品リスト
${productList}
${prevSection}
## 出力形式（厳守）
以下のJSONオブジェクトのみを出力すること。
{
  "title": "週間同人誌ランキング（○月第○週）",
  "items": [
    {
      "productId": "商品ID（上のリストのID:の後の値）",
      "title": "商品タイトル",
      "comment": "店員コメント（20〜40字、日本語）"
    }
  ]
}

## ルール
- 上位ほど話題性・テーマの新鮮さを考慮すること
- コメントはメロンブックスの店員ポップのような親しみやすいトーンで。あらすじに無い中身を作らないこと
- 載せるのは${range}（全ての商品を入れる必要はない）${prevRule}`;

        const messages = [{ role: 'user', content: '週間ランキングを生成してください。' }];
        const response = await Utils.callChatAPI(messages, systemPrompt);

        let parsed;
        try {
            const jsonMatch = response.match(/\{[\s\S]*\}/);
            parsed = JSON.parse(jsonMatch ? jsonMatch[0] : response);
        } catch (e) {
            throw new Error('ランキングデータの解析に失敗しました');
        }

        // リストにある商品だけ・重複は1つに・題名は実際の商品名を使う
        const items = [];
        (Array.isArray(parsed && parsed.items) ? parsed.items : []).forEach(it => {
            const pid = it && this._str(it.productId).replace(/^ID:/i, '');
            const product = pid ? products.find(p => p.id === pid) : null;
            if (!product || items.some(x => x.productId === product.id)) return;
            items.push({ productId: product.id, title: product.title, comment: this._str(it.comment) });
        });
        if (items.length === 0) {
            throw new Error('ランキングに載せる商品を特定できませんでした');
        }

        const ranking = {
            id: Utils.generateId(),
            title: this._str(parsed.title) || '週間ランキング',
            items,
            createdAt: Date.now()
        };
        m.rankings.push(ranking);
        Utils.saveData();
        Utils.showToast(I18n.t('t.melon_ranking_done', '✓ ランキング生成完了'));
        this.switchTab('ranking', true);
    },

    // ===== 削除 =====
    shareToLine(productId) {
        const m = this._ensureData();
        const product = (m.products || []).find(p => p.id === productId);
        if (!product) return;
        const circle = (m.circles || []).find(c => c.id === product.circleId);
        if (typeof LineTalk !== 'undefined') {
            LineTalk.showShareCharSelect('product', {
                title: product.title || '',
                circleName: circle ? circle.name : '',
                coverEmoji: '📖',
                price: product.price || '',
                productId: product.id
            });
        }
    },

    deleteProduct(id) {
        const m = this._ensureData();
        const target = (m.products || []).find(x => x.id === id);
        if (!confirm(I18n.t('melon.confirm_delete_product', { title: target ? (target.title || '') : '' }))) return;
        m.products = (m.products || []).filter(p => p.id !== id);
        m.favorites = (m.favorites || []).filter(f => f !== id);
        // 顺手清掉生成封面 blob（对齐 twitter.js/forum.js/pixiv-illust.js 的删除路径清理惯例）
        if (target?.generatedCoverId && typeof IllustGallery !== 'undefined') {
            IllustGallery.remove(target.generatedCoverId).catch(() => {});
        }
        // カート内の亡霊項目も削除（残ると削除も表示もできない不可視カートアイテムになる）
        m.cart = (m.cart || []).filter(c => c.productId !== id);
        // 各期のランキングからもこの本の行を外す（残るとタップできない行になる）
        (m.rankings || []).forEach(r => { r.items = (r.items || []).filter(it => it.productId !== id); });
        // 書籍化で結ばれていた Pixiv 連載側の紐付けも外す
        const _novels = (AppState.data.pixivData && AppState.data.pixivData.novels) || [];
        _novels.forEach(n => { if (n && n.melonbooksProductId === id) n.melonbooksProductId = null; });
        Utils.saveData();
        this._updateCartBadge();
        Utils.showToast(I18n.t('t.melon_product_deleted', '商品を削除しました'));
        Navigation.goTo('melonbooks');
    },

    deleteCircle(id) {
        const m = this._ensureData();
        const target = (m.circles || []).find(c => c.id === id);
        if (!confirm(I18n.t('melon.confirm_delete_circle', { name: target ? (target.name || '') : '' }))) return;
        m.circles = (m.circles || []).filter(c => c.id !== id);
        // 関連商品のcircleIdをnullに
        (m.products || []).forEach(p => { if (p.circleId === id) p.circleId = null; });
        // イベント参加リストから除去
        (m.events || []).forEach(e => { e.circleIds = (e.circleIds || []).filter(cid => cid !== id); });
        // SNS の同人作家との紐付けを外す（その人はまた別のサークルを持てる）
        this._fanFriends().forEach(f => { if (f && f.melonbooksCircleId === id) f.melonbooksCircleId = null; });
        Utils.saveData();
        Utils.showToast(I18n.t('t.melon_circle_deleted', 'サークルを削除しました'));
        Navigation.goTo('melonbooks');
    },

    deleteEvent(id) {
        const m = this._ensureData();
        const target = (m.events || []).find(e => e.id === id);
        if (!confirm(I18n.t('melon.confirm_delete_event', { name: target ? (target.name || '') : '' }))) return;
        m.events = (m.events || []).filter(e => e.id !== id);
        // 関連商品のeventIdをnullに。まだ予約受付中の本は販売中にする（即売会が無くなると自動では進まなくなるため）
        (m.products || []).forEach(p => {
            if (p.eventId !== id) return;
            p.eventId = null;
            if (p.status === 'preorder') p.status = 'on_sale';
        });
        // 近期动向に残っているこの即売会の記録も消す（他の板块が、もう無い即売会の話をしないように）
        this._removeEventNews(target || { id });
        Utils.saveData();
        Utils.showToast(I18n.t('t.melon_event_deleted', 'イベントを削除しました'));
        Navigation.goTo('melonbooks');
    },

    // ===== カート =====
    addToCart(productId) {
        const m = this._ensureData();
        if (m.cart.find(c => c.productId === productId)) {
            Utils.showToast(I18n.t('t.melon_already_in_cart', 'すでにカートに入っています'));
            return;
        }
        m.cart.push({ productId, quantity: 1, addedAt: Date.now() });
        Utils.saveData();
        Utils.showToast(I18n.t('t.melon_added_to_cart', 'カートに追加しました'));
        this._updateCartBadge();
        if (AppState.currentScreen === 'melonbooks-detail') this.renderProductDetail();
    },

    removeFromCart(productId) {
        const m = this._ensureData();
        m.cart = m.cart.filter(c => c.productId !== productId);
        Utils.saveData();
        Utils.showToast(I18n.t('t.melon_removed_from_cart', 'カートから削除しました'));
        this._updateCartBadge();
        if (AppState.currentScreen === 'melonbooks-cart') this.renderCart();
    },

    purchase() {
        const m = this._ensureData();
        if (m.cart.length === 0) { Utils.showToast(I18n.t('t.melon_cart_empty', 'カートが空です')); return; }

        const productIds = m.cart.map(c => c.productId);
        const total = m.cart.reduce((sum, c) => {
            const p = (m.products || []).find(x => x.id === c.productId);
            const price = parseInt((p?.price || '0').replace(/[^0-9]/g, '')) || 0;
            return sum + price * c.quantity;
        }, 0);

        // LINE Pay 残高チェック
        if (typeof LinePay !== 'undefined') {
            LinePay._ensureWallet();
            const wallet = AppState.data.wallet;
            if (wallet.balance < total) {
                if (confirm(I18n.t('melon.balance_insufficient', { balance: wallet.balance.toLocaleString(), total: total.toLocaleString() }))) {
                    LinePay.showChargePanel();
                }
                return;
            }
            // 残高から差し引き
            wallet.balance -= total;
            wallet.transactions.push({
                id: Utils.generateId(), type: 'purchase', amount: -total,
                targetName: I18n.t('melon.purchase_target_name', 'メロンブックス'), targetId: null,
                description: I18n.t('melon.purchase_desc_count', { n: productIds.length }),
                relatedPurchaseId: null, // 下で更新
                timestamp: Date.now()
            });
        }

        const purchaseId = Utils.generateId();
        m.purchaseHistory.push({
            id: purchaseId,
            productIds,
            totalPrice: `¥${total.toLocaleString()}`,
            totalPriceNumeric: total,
            purchasedAt: Date.now()
        });

        // 関連付け
        if (typeof LinePay !== 'undefined' && AppState.data.wallet.transactions.length > 0) {
            const lastTx = AppState.data.wallet.transactions[AppState.data.wallet.transactions.length - 1];
            if (lastTx.type === 'purchase') lastTx.relatedPurchaseId = purchaseId;
        }

        m.cart = [];
        Utils.saveData();
        Utils.showToast(I18n.t('t.melon_purchase_done', '✓ 購入完了！'));
        this._updateCartBadge();
        this.renderCart();
    },

    renderCart() {
        const m = this._ensureData();
        const titleEl = document.getElementById('melonCartTitle');
        if (titleEl) titleEl.textContent = I18n.t('melon.cart_title_count', { n: m.cart.length });

        const content = document.getElementById('melonCartContent');
        if (!content) return;

        if (m.cart.length === 0) {
            // 购入履歴を表示
            const history = (m.purchaseHistory || []).slice().reverse();
            content.innerHTML = `
                <div class="melon-empty">
                    <div class="empty-state-icon">${this._SVG.cart}</div>
                    <div class="empty-state-text">${I18n.t('melon.cart_empty', 'カートは空です')}</div>
                </div>
                ${history.length > 0 ? `
                <h3 class="melon-section-title" style="margin-top:20px;">${I18n.t('melon.purchase_history_header', '購入履歴')}</h3>
                ${history.map(h => `
                    <div class="melon-purchase-history-item">
                        <div class="melon-purchase-date">${this._timeAgo(h.purchasedAt)}</div>
                        <div class="melon-purchase-items">${I18n.t('melon.purchase_count_unit', { n: h.productIds.length })}</div>
                        <div class="melon-purchase-total">${this._escHtml(h.totalPrice)}</div>
                    </div>`).join('')}` : ''}`;
            return;
        }

        let total = 0;
        const itemsHtml = m.cart.map(c => {
            const p = (m.products || []).find(x => x.id === c.productId);
            if (!p) return '';
            const circle = this._getCircle(p.circleId);
            const price = parseInt((p.price || '0').replace(/[^0-9]/g, '')) || 0;
            total += price * c.quantity;
            return `
            <div class="melon-cart-item">
                <div class="melon-cart-item-cover">${this._coverPlaceholder(p, 'mini')}</div>
                <div class="melon-cart-item-info">
                    <div class="melon-cart-item-title">${this._escHtml(p.title)}</div>
                    <div class="melon-cart-item-circle">${this._escHtml(circle ? circle.name : '')}</div>
                    <div class="melon-cart-item-price">${this._escHtml(p.price || '---')}</div>
                </div>
                <button class="melon-cart-remove" onclick="Melonbooks.removeFromCart('${p.id}')">✕</button>
            </div>`;
        }).join('');

        content.innerHTML = `
            ${itemsHtml}
            <div class="melon-cart-total">
                <span>${I18n.t('melon.cart_total_label', '合計')}</span>
                <span class="melon-price">¥${total.toLocaleString()}</span>
            </div>`;
    },

    _updateCartBadge() {
        const m = this._ensureData();
        const badge = document.getElementById('melonCartBadge');
        if (badge) {
            badge.textContent = m.cart.length;
            badge.style.display = m.cart.length > 0 ? 'flex' : 'none';
        }
    },

    // ===== 商品ステータス管理 =====

    // 手动切换商品状态
    cycleStatus(productId) {
        const m = this._ensureData();
        const p = (m.products || []).find(x => x.id === productId);
        if (!p) return;

        const order = ['upcoming', 'preorder', 'on_sale', 'mail_order', 'sold_out'];
        const currentIdx = order.indexOf(p.status || 'on_sale');
        p.status = order[(currentIdx + 1) % order.length];
        Utils.saveData();
        Utils.showToast(I18n.t('t.melon_status_changed', { x: this._STATUS_LABELS[p.status] }));
        if (AppState.currentScreen === 'melonbooks-detail') this.renderProductDetail();
    },

    // 绑定商品到下一个剧情节点（下次发布剧情时状态自动推进）
    bindToNextPlot(productId) {
        const m = this._ensureData();
        const p = (m.products || []).find(x => x.id === productId);
        if (!p) return;

        // 次の話で進む先があるのは「告知」「予約受付中」だけ。それ以外は紐付けない（何も起きない予約を残さない）
        if (p.status !== 'upcoming' && p.status !== 'preorder') {
            Utils.showToast(I18n.t('t.melon_status_no_next', 'この状態から自動で進む先はありません（「状態変更」で手動で切り替えられます）'), 3500);
            return;
        }
        // 标记：下次 plotProgress 新增时触发
        p.statusPlotId = '__next__';
        Utils.saveData();
        Utils.showToast(I18n.t('t.melon_status_next_plot', '次の剧情更新で状態が変わります'));
        if (AppState.currentScreen === 'melonbooks-detail') this.renderProductDetail();
    },

    // 在 Forum 发布新剧情时调用（需要 Forum 侧集成）
    onPlotPublished(plotId) {
        const m = this._ensureData();
        let changed = false;

        (m.products || []).forEach(p => {
            if (p.statusPlotId === '__next__') {
                p.statusPlotId = plotId; // 绑定到实际的 plotId
                // 立即推进状态
                const transitions = { upcoming: 'preorder', preorder: 'on_sale' };
                const nextStatus = transitions[p.status];
                if (nextStatus) {
                    p.status = nextStatus;
                    changed = true;
                }
                p.statusPlotId = null;
            }
        });

        // 即売会档期推进：'__next__' 紐付けの即売会を1段進める（商品推进とは独立に追加）
        (m.events || []).forEach(ev => {
            if (ev.phasePlotId === '__next__') {
                if (this._advanceEventPhase(ev)) changed = true;
                ev.phasePlotId = null;
            }
        });

        if (changed) {
            Utils.saveData();
            if (AppState.currentScreen === 'melonbooks') this._renderCurrentTab();
        }
    },

    // ===== 即売会 档期（phase）管理 =====
    // 即売会の档期を1段進める統一ヘルパー（剧情推进・手动 cycle 共用 — 副作用を集中管理）
    _advanceEventPhase(ev) {
        if (!ev) return false;
        const order = this._EVENT_PHASE_ORDER;
        const idx = order.indexOf(ev.phase || 'announced');
        if (idx < 0 || idx >= order.length - 1) return false; // 既に closed か不正値
        ev.phase = order[idx + 1];
        ev.isUpcoming = (ev.phase !== 'closed'); // 派生フィールド同期
        // 副作用①：preopen に進んだ時に doujin_event を発射（事件流と闸门を同期）
        if (ev.phase === 'preopen' && typeof Utils !== 'undefined' && Utils.emitEvent) {
            Utils.emitEvent('doujin_event', 'melonbooks', {
                title: ev.name,
                summary: `${this._EVENT_TYPES_JA[ev.type] || ''}・${(ev.circleIds || []).length}サークル参加`,
                phase: 'preopen',
                venue: ev.venue || '',
                eventId: ev.id
            });
        }
        // 副作用①'：open に進んだ時、この即売会の新刊（予約受付中）を販売中にし、ここで初めて「新刊」の動向を出す
        if (ev.phase === 'open') {
            const m = this._ensureData();
            let n = 0;
            (m.products || []).forEach(p => {
                if (p.eventId === ev.id && p.status === 'preorder') { p.status = 'on_sale'; n++; }
            });
            if (n > 0 && typeof Utils !== 'undefined' && Utils.emitEvent) {
                Utils.emitEvent('doujin_published', 'melonbooks', { title: `新刊${n}冊頒布開始`, summary: ev.name, eventId: ev.id });
            }
        }
        // 副作用②：closed に進んだ時に closedAtPlotCount を記録（終了余韻ウィンドウ判定用）
        if (ev.phase === 'closed') {
            ev.closedAtPlotCount = (((AppState.data.broadcast && AppState.data.broadcast.plotProgress) || []).length);
            // 副作用③：即売会終了時、関連商品を自動で通販に移行
            const m = this._ensureData();
            (m.products || []).forEach(p => {
                if (p.eventId === ev.id && p.status === 'on_sale') {
                    p.status = 'mail_order';
                }
            });
        }
        return true;
    },

    // 即売会を次の剧情ノードに紐付け（下次发布剧情时档期が1段進む）
    bindEventToNextPlot(eventId) {
        const m = this._ensureData();
        const ev = (m.events || []).find(e => e.id === eventId);
        if (!ev) return;
        if (ev.phase === 'closed') { Utils.showToast(I18n.t('t.melon_event_already_closed', 'この即売会はすでに終了しています')); return; }
        ev.phasePlotId = '__next__';
        Utils.saveData();
        Utils.showToast(I18n.t('t.melon_event_phase_next_plot', '次の剧情更新で開催状況が進みます'));
        if (AppState.currentScreen === 'melonbooks-event') this.renderEventPage();
    },

    // 手动推进即売会档期
    cycleEventPhase(eventId) {
        const m = this._ensureData();
        const ev = (m.events || []).find(e => e.id === eventId);
        if (!ev) return;
        if (!this._advanceEventPhase(ev)) {
            Utils.showToast(I18n.t('t.melon_event_already_closed', 'この即売会はすでに終了しています'));
            return;
        }
        Utils.saveData();
        Utils.showToast(I18n.t('t.melon_event_phase_advanced', { x: this._EVENT_PHASE_LABELS[ev.phase] || ev.phase }));
        if (AppState.currentScreen === 'melonbooks-event') this.renderEventPage();
        else if (AppState.currentScreen === 'melonbooks') this._renderCurrentTab();
    },

    // 展会话题闸门：论坛/推特据此判断「现在能不能聊同人即売会、能聊什么」
    // 返回 { open:bool, stage:'preopen'|'open'|'closed'|null, events:[], topics:[] }
    // 話題の窓に入っている即売会（開催間近・開催中・終了直後）
    _eventsInTopicWindow() {
        const m = this._ensureData();
        const plotLen = (((AppState.data.broadcast && AppState.data.broadcast.plotProgress) || []).length);
        return (m.events || []).filter(ev => {
            const phase = ev.phase || 'announced';
            if (phase === 'preopen' || phase === 'open') return true;
            return phase === 'closed' && typeof ev.closedAtPlotCount === 'number' && (plotLen - ev.closedAtPlotCount) < 1;
        });
    },
    // 近期动向の1件を他の板块に見せてよいか：即売会に紐づく動向は、その即売会が話題の窓にある間だけ
    // （闸門が「即売会は存在しない」と言っているのに、動向に展会名が残るのを防ぐ）。Utils.getEventContextPrompt から呼ばれる
    isEventNewsVisible(e) {
        if (!e) return false;
        const d = e.data || {};
        if (e.type !== 'doujin_event' && !d.eventId) return true;
        const live = this._eventsInTopicWindow();
        if (d.eventId) return live.some(ev => ev.id === d.eventId);
        return live.some(ev => ev.name === d.title);   // eventId の無い旧記録は名前で照合
    },
    // 即売会を消す時、近期动向に残るその即売会の記録も消す
    _removeEventNews(ev) {
        if (!ev || !Array.isArray(AppState.data.recentEvents)) return;
        AppState.data.recentEvents = AppState.data.recentEvents.filter(e => {
            const d = (e && e.data) || {};
            if (d.eventId) return d.eventId !== ev.id;
            return !(e && e.type === 'doujin_event' && ev.name && d.title === ev.name);
        });
    },

    getEventTopicGate() {
        const m = this._ensureData();
        const plotLen = (((AppState.data.broadcast && AppState.data.broadcast.plotProgress) || []).length);
        const inWindow = [];
        (m.events || []).forEach(ev => {
            const phase = ev.phase || 'announced';
            if (phase === 'preopen' || phase === 'open') {
                inWindow.push(ev);
            } else if (phase === 'closed') {
                // 終了余韻ウィンドウ：closedAtPlotCount が数値、かつ終了後まだ次の剧情が出ていない時のみ
                // （null / 非数値は明示的に窓外扱い — NaN を算術判定に入れない）
                if (typeof ev.closedAtPlotCount === 'number' && (plotLen - ev.closedAtPlotCount) < 1) {
                    inWindow.push(ev);
                }
            }
            // announced は窓外（即売会はまだ「未来の予定」、热议すべきでない）
        });
        if (inWindow.length === 0) {
            return { open: false, stage: null, events: [], topics: [] };
        }
        // stage：最も活発な档期を採用（open > preopen > closed）
        const priority = { open: 3, preopen: 2, closed: 1 };
        let stage = 'closed';
        inWindow.forEach(ev => {
            if ((priority[ev.phase] || 0) > (priority[stage] || 0)) stage = ev.phase;
        });
        const TOPICS = {
            preopen: ['新刊予告', '参加サークル告知', '開催への期待'],
            open: ['会場の様子', '新刊速報', '戦利品速報'],
            closed: ['戦利品報告', '参加レポ・感想']
        };
        return {
            open: true,
            stage,
            // 採用した档期にある即売会だけを返す（終了直後のものを「開催間近」として並べない）
            events: inWindow.filter(ev => ev.phase === stage).map(ev => ({ name: ev.name, type: ev.type, venue: ev.venue || '', phase: ev.phase })),
            topics: TOPICS[stage] || []
        };
    },

    // ===== ヘルパー =====
    _getCircle(id) {
        return (this._ensureData().circles || []).find(c => c.id === id) || null;
    },

    // 收口：转发 Utils.escapeHtml（str||'' 保留原 falsy→'' 语义）
    _escHtml(str) {
        return Utils.escapeHtml(str || '');
    },

    _timeAgo(ts) {
        if (!ts) return '';
        const diff = Date.now() - ts;
        const min = Math.floor(diff / 60000);
        if (min < 1) return I18n.t('melon.timeago_now', 'たった今');
        if (min < 60) return I18n.t('melon.timeago_min', { n: min });
        const hr = Math.floor(min / 60);
        if (hr < 24) return I18n.t('melon.timeago_hour', { n: hr });
        return I18n.t('melon.timeago_day', { n: Math.floor(hr / 24) });
    },

    // ===== 表紙画像生成 =====

    _hasImageApi() {
        // 大review A2/C1 修（2026-08-07）：按板块生效配置判断（绑定预设→预设的 key；未绑定→全局，行为不变）
        const config = PixivIllust.resolveModuleConfig('melonbooks').config;
        const modules = AppState.data.imageGenModules || {};
        return !!(config && config.key && config.provider && modules.melonbooks !== false);
    },

    // 商品情報 + 世界書 → 英語プロンプト生成
    async _buildCoverPrompt(product) {
        const circle = this._getCircle(product.circleId);
        const tags = (product.tags || []).join(', ');

        // 世界書からキャラ外見抽出（タイトル + あらすじ + タグで照合）
        // 预存外貌 tag の角色条目（title 精确匹配）は除外 —— 外貌は代码层で拼接、省 token
        const storedChars = PixivIllust.getStoredCharTags();
        const storedNames = storedChars.map(c => c.name);
        // 表紙に描く人物（商品のキャラクター欄。無ければ CP の二人。どちらも無ければ空＝従来通り文面だけで決まる）
        const coverChars = this._coverChars(product);
        const searchText = `${product.title} ${product.sampleText || ''} ${tags}${coverChars.length ? ' ' + coverChars.join(' ') : ''}`;
        const wbIds = Utils.getActiveWorldBookIds();
        let charAppearance = '';
        wbIds.forEach(wbId => {
            const book = (AppState.data.worldBooks || []).find(b => b.id === wbId);
            if (book && book.entries) {
                book.entries.filter(e => e.enabled !== false).forEach(e => {
                    if (storedNames.includes((e.title || '').trim())) return;
                    const titleMatch = e.title && searchText.includes(e.title);
                    const keyMatch = (e.keys || []).some(k => k && searchText.includes(k));
                    if (titleMatch || keyMatch) {
                        charAppearance += `【${e.title}】${e.content}\n`;
                    }
                });
            }
        });
        charAppearance = charAppearance.substring(0, 1200);

        const systemPrompt = `You are a prompt engineer for anime image generation (NovelAI V4.5).
Generate English Danbooru-style tags for a doujinshi (fan-made book) cover illustration.

CRITICAL — Character Separation Format:
When the cover has MULTIPLE characters, you MUST output in this structured format:

[SCENE] scene tags, composition, quality tags, cover page
[CHAR1] first character's appearance tags (hair, eyes, clothing, gender tag)
[CHAR2] second character's appearance tags

When the cover has only ONE character, output flat tags (no [SCENE]/[CHAR] markers). If a FIXED-APPEARANCE CHARACTERS section appears at the end of these instructions, its rules take priority over this for the characters it lists.

Rules:
- This is a BOOK COVER illustration — include cover_page tag in [SCENE]
- Compose it as the kind of cover that this Type of doujin product actually carries when sold at a doujin shop
- Each [CHAR] section MUST include the character's gender tag (1girl or 1boy) as the FIRST tag
- Extract character appearance from the provided character info — STRICTLY separate each character's attributes
- For well-known anime/manga/game characters, include their name tag: character_name (series_name)
- For original characters, use only visual descriptors
- Include mood/atmosphere tags that match the synopsis
- Include quality tags: masterpiece, best quality, amazing quality
- IMPORTANT: If characters are mentioned in the synopsis or character database, they MUST appear prominently in the illustration — never generate background-only/scenery-only images when characters are referenced
- Do NOT include negative prompt tags
- Keep each section under 40 words${coverChars.length ? `
- The people on the cover are the ones listed under Characters. A narrator or viewpoint character in the synopsis does not become a cover subject because of that` : ''}${PixivIllust.fixedCharPromptSection(storedChars)}`;

        const userMsg = `Doujinshi info:
Title: ${product.title}
Type: ${product.type} (${this._PRODUCT_TYPES_JA[product.type] || product.type})
Circle: ${circle?.name || 'unknown'}
Tags: ${tags}${coverChars.length ? `
Characters: ${coverChars.join(', ')}` : ''}
Synopsis: ${product.sampleText || '(none)'}
${charAppearance ? `\nCharacter appearance database:\n${charAppearance}` : ''}

Generate cover illustration tags (use [SCENE]/[CHAR1]/[CHAR2] format if multiple characters):`;

        try {
            const raw = await Utils.callChatAPI([{ role: 'user', content: userMsg }], systemPrompt);
            // [SCENE]/[CHAR] 解析 + 预存外貌 tag 合并（共用逻辑）。coverChars を渡す＝モデルが名前を書き損ねても预存 tag が落ちない
            const parsed = PixivIllust.parseTagPromptOutput(raw, storedChars, coverChars);
            return { positive: parsed.positive, negative: '', charCaptions: parsed.charCaptions };
        } catch (e) {
            console.error('[Melonbooks ImageGen] Prompt build failed:', e);
            return null;
        }
    },

    // ===== 表紙の画風（v2.301.0）=====
    // 画風プール（設定 → 生図）が空なら null ＝ 今まで通り生図設定のデフォルト。
    // サークル主が SNS の同人作家なら、その人のツイート画像と同じ決め方（Twitter._artStyleFor：指定／固定／「公式の画風」も含む）。
    // それ以外のサークルは、初回にサークル id から1件決めて circle.artStyleId に記録し、プールにその画風がある限り変えない。
    _coverStyleFor(product) {
        const pool = (AppState.data.artStylePool || []).filter(s => s && s.id && (s.prompt || '').trim());
        if (!pool.length) return null;
        const circle = product ? this._getCircle(product.circleId) : null;
        if (!circle) return null;
        if (circle.twitterHandle && typeof Twitter !== 'undefined' && Twitter._artStyleFor) {
            const fan = this._fanFriends().find(f => f && this._normHandle(f.handle) === this._normHandle(circle.twitterHandle));
            const before = fan ? fan.artStyleId : undefined;
            const style = Twitter._artStyleFor({ source: 'fan', authorHandle: circle.twitterHandle });
            if (fan && fan.artStyleId !== before) Utils.saveData();   // _artStyleFor がフォロー中の絵師に画風を固定した
            return style || null;
        }
        const kept = circle.artStyleId ? pool.find(s => s.id === circle.artStyleId) : null;
        if (kept) return kept;
        const key = String(circle.id || circle.name || '');
        let x = 0;
        for (let i = 0; i < key.length; i++) x = (x * 31 + key.charCodeAt(i)) >>> 0;
        const picked = pool[x % pool.length];
        circle.artStyleId = picked.id;
        Utils.saveData();
        return picked;
    },

    // 非同期で表紙画像を生成
    async _generateProductCovers(products) {
        if (!this._hasImageApi()) return;

        // D4（2026-08-07 阶段3）：melonbooks 板块绑定的预设生效 config——未绑定时与全局逐字节一致
        const { config } = PixivIllust.resolveModuleConfig('melonbooks');
        const targets = products.filter(p => !p.generatedCoverId);
        if (targets.length === 0) return;

        console.log(`[Melonbooks ImageGen] Generating covers for ${targets.length} products`);

        // 表紙は縦長。D5（2026-08-07 阶段4）：按尺寸分炉——不再按 provider 分叉，一律传本板块固定尺寸；
        // NAI 走 dispatchGenerate → generateWithNovelAI 内部会把这个值 snap 到 NAI 面板法定枚举（832x1216 竖版）
        const imgSize = '768x1024';

        // D5（2026-08-07 阶段4）：批量生成失败可见化——统计失败张数，批次结束给一条汇总 toast（不逐张刷屏）
        let failCount = 0;

        for (const product of targets) {
            try {
                const prompt = await this._buildCoverPrompt(product);
                if (!prompt) continue;

                const artStyle = this._coverStyleFor(product);
                const blobs = await PixivIllust.dispatchGenerate({
                    positivePrompt: prompt.positive, negativePrompt: prompt.negative,
                    size: imgSize, count: 1, config, charCaptions: prompt.charCaptions, moduleKey: 'melonbooks',
                    styleOverride: artStyle ? artStyle.prompt : undefined
                });

                if (blobs && blobs.length > 0) {
                    const id = 'melon_cover_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
                    await IllustGallery.save(id, blobs[0]);
                    product.generatedCoverId = id;
                    Utils.saveData();

                    // DOM差替（カード + 詳細ページ両方）
                    this._replaceCoversInDOM(product);
                    console.log(`[Melonbooks ImageGen] Cover generated for: ${product.title}`);
                } else {
                    failCount++;
                    console.error('[Melonbooks ImageGen] No image returned for:', product.title);
                }
            } catch (e) {
                failCount++;
                console.error('[Melonbooks ImageGen] Failed for:', product.title, e);
            }
        }

        if (failCount > 0) {
            Utils.showToast(I18n.t('t.melon_cover_batch_fail', { n: failCount }));
        }
    },

    // DOM上の表紙を差し替え
    async _replaceCoversInDOM(product) {
        const url = await IllustGallery.getUrl(product.generatedCoverId);
        if (!url) return;

        // カード内のカバー
        document.querySelectorAll('.melon-cover').forEach(cover => {
            const card = cover.closest('.melon-product-card');
            if (card && card.onclick?.toString().includes(product.id)) {
                cover.classList.add('melon-cover-generated');
                const placeholder = cover.querySelector('.melon-bookish');
                if (placeholder) {
                    placeholder.remove();
                    const img = document.createElement('img');
                    img.src = url;
                    img.className = 'melon-cover-img';
                    img.alt = product.title;
                    cover.insertBefore(img, cover.firstChild);
                }
            }
        });

        // 詳細ページ
        const detailCover = document.querySelector('.melon-detail-cover .melon-bookish');
        if (detailCover && this.currentProductId === product.id) {
            const parent = detailCover.parentElement;
            parent.classList.add('melon-cover-generated');
            parent.onclick = () => this._viewFullCover(product.generatedCoverId);
            detailCover.remove();
            const img = document.createElement('img');
            img.src = url;
            img.className = 'melon-detail-cover-img';
            img.alt = product.title;
            parent.insertBefore(img, parent.firstChild);
        }
    },

    // 生成済み表紙をロード（レンダリング後に呼ぶ）
    async _loadGeneratedCovers(container) {
        if (!container) return;
        const imgs = container.querySelectorAll('img[data-illust-id]');
        for (const img of imgs) {
            const id = img.dataset.illustId;
            if (id && !img.getAttribute('src')) {
                try {
                    const url = await IllustGallery.getUrl(id);
                    if (url) img.src = url;
                } catch (e) {
                    console.error('[Melonbooks] Failed to load cover:', id, e);
                }
            }
        }
    },

    // 表紙フルスクリーン表示
    async _viewFullCover(illustId) {
        const url = await IllustGallery.getUrl(illustId);
        if (!url) return;
        const overlay = document.createElement('div');
        overlay.className = 'tw-fullimg-overlay';
        overlay.innerHTML = `<img src="${url}" class="tw-fullimg">`;
        overlay.onclick = () => overlay.remove();
        document.body.appendChild(overlay);
    }
};
