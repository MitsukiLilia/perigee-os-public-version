// Perigee OS - 微博模块（中文同人圈生态、v2.71.0）
// 详见 docs/superpowers/specs/2026-05-23-weibo-module-design.md
// 详见 docs/superpowers/plans/2026-05-23-weibo-module-plan.md
//
// 铁律（重申）：
// 1. 所有 LLM 生成内容（NPC bio / 微博 / 评论 / 私信 / 热搜 / 超话描述）强制简体中文
// 2. 默认账户使用通用占位「Perigee 用户」、不指向真实账号
// 3. 沉浸感铁律 — 不加 NPC 管理 UI、自动播种零 toast/modal

const Weibo = {
    currentTab: 'home',
    _homeSubTab: 'follow',
    _discoverSubTab: 'trend',
    _notifSubTab: 'mention',

    // ========== 初始化 + 导航 ==========

    init() {
        this.render();
        this.bindEvents();
        this.applyDarkMode();
        setTimeout(() => this._maybeSeedWeiboNpcs().catch(() => {}), 200);
        // 进入微博时扫一遍 broadcast.officialInfo (category=twitter)、零 token 搬运到 info_station NPC
        setTimeout(() => this._scanForBroadcastTweetTranslations(), 300);
    },

    render() {
        this.renderTopBar();
        this.renderHome();
        this.renderDiscover();
        this.renderNotif();
        this.renderProfile();
    },

    bindEvents() {
        const navBtns = document.querySelectorAll('#weibo .wb-nav-btn');
        navBtns.forEach(btn => {
            btn.onclick = () => this.switchTab(btn.dataset.tab);
        });
    },

    // 子页面统一切换（仿真真微博的全屏页面跳转、覆盖底部 nav）
    _openSubScreen(id, innerHtml) {
        const weibo = document.getElementById('weibo');
        if (!weibo) return null;
        // 同 id 已存在就先移除（避免重复）
        const existed = document.getElementById(id);
        if (existed) existed.remove();
        const node = document.createElement('div');
        node.id = id;
        node.className = 'wb-sub-screen';
        node.innerHTML = innerHtml;
        weibo.appendChild(node);
        return node;
    },

    _closeSubScreen(id) {
        const n = document.getElementById(id);
        if (n) n.remove();
    },

    // 桌面通知中心直达私信（v2.192 B4）：先置子 tab 再进 app
    openDmTab() {
        this._notifSubTab = 'dm';
        Navigation.goTo('weibo');
        this.switchTab('notif');
    },

    switchTab(tab) {
        this.currentTab = tab;
        document.querySelectorAll('#weibo .wb-nav-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
        document.querySelectorAll('#weibo .weibo-tab-screen').forEach(s => s.style.display = s.dataset.tab === tab ? 'block' : 'none');
        this.renderTopBar();
        if (tab === 'home') this.renderHome();
        if (tab === 'discover') this.renderDiscover();
        if (tab === 'notif') this.renderNotif();
        if (tab === 'profile') this.renderProfile();
    },

    renderTopBar() {
        const bar = document.getElementById('weiboTopBar');
        if (!bar) return;
        const titles = {
            home: I18n.t('weibo.top_home', '首页'),
            discover: I18n.t('weibo.top_discover', '发现'),
            notif: I18n.t('weibo.top_notif', '消息'),
            profile: I18n.t('weibo.top_profile', '设置')
        };
        const refreshBtn = this.currentTab === 'home'
            ? `<button class="wb-top-action ${this._refreshing ? 'wb-refreshing' : ''}" id="wbTopRefresh" aria-label="refresh" ${this._refreshing ? 'disabled' : ''}>
                <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/></svg>
            </button>`
            : '';
        // 发微博按钮（铅笔图标）— 所有 tab 都显示、点击进 composer
        const composeBtn = `<button class="wb-top-action" id="wbTopCompose" aria-label="compose">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>
        </button>`;
        // 返回键纳入顶栏三段流（左）— 整条 top-bar padding-top 已含灵动岛安全区
        const backBtn = `<button class="wb-back-home" id="wbBackHome" aria-label="back">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2"><path d="M15 5L8 12l7 7"/></svg>
        </button>`;
        bar.innerHTML = `${backBtn}<div class="wb-top-title">${titles[this.currentTab] || ''}</div><div class="wb-top-actions">${refreshBtn}${composeBtn}</div>`;
        const bb = document.getElementById('wbBackHome');
        if (bb) bb.onclick = () => Navigation.goTo('desktop');
        const rb = document.getElementById('wbTopRefresh');
        if (rb) rb.onclick = () => this.refreshHome();
        const cb = document.getElementById('wbTopCompose');
        if (cb) cb.onclick = () => this.openComposer();
    },

    refreshHome() {
        // 并发刷新保护 —— 用户在 LLM 请求未回来时再次点刷新会触发竞态种子 / 重复生成 / 数据写花
        if (this._refreshing) {
            Utils.showToast(I18n.t('weibo.refresh_in_progress', '正在刷新中、请稍候片刻'), 2200);
            return;
        }

        // 先扫一遍放送局新转存的推特官情报、零 token 搬运成 info_station 微博（在刷新主流程之前）
        this._scanForBroadcastTweetTranslations();

        const wd = AppState.data.weiboData || {};
        const npcCount = (wd.fanFriends || []).length;
        const cp = AppState.data.broadcast?.cpSettings || {};
        const cpReady = !!(cp.cpCharA || cp.cpCharB || cp.productionName);
        const count = wd.autoGenWeiboCount || 4;

        // NPC 池空：先尝试种子、否则提示用户先去放送局填 CP
        if (npcCount === 0) {
            if (!cpReady) {
                Utils.showToast(I18n.t('weibo.refresh_need_cp', '请先在放送局填写 CP 角色或作品名、用于生成中文圈 NPC'), 4000);
                return;
            }
            this._refreshing = true;
            this.renderTopBar();   // v2.144.0 刷新键置灰转圈（_refreshing 纯派生）
            Utils.showToast(I18n.t('weibo.seeding_npcs', '正在初始化中文圈 NPC、请稍等 10-20 秒...'), 8000);
            this._maybeSeedWeiboNpcs().then(() => {
                return this._generateNpcWeibos(count, '');
            }).then(() => {
                if (this.currentTab === 'home') this.renderHome();
            }).catch(e => {
                console.warn('[Weibo refresh] seed/gen failed', e);
                Utils.showToast(I18n.t('weibo.refresh_failed', '刷新失败：') + (e?.message || 'API 调用出错'), 5000);
            }).finally(() => {
                this._refreshing = false;
                this.renderTopBar();   // 恢复刷新键
            });
            this._maybeSeedHotsearch('').catch(() => {});
            return;
        }

        this._refreshing = true;
        this.renderTopBar();   // v2.144.0 刷新键置灰转圈（_refreshing 纯派生）
        Utils.showToast(I18n.t('weibo.refreshing', '刷新中...'));
        this._generateNpcWeibos(count, '').then(() => {
            if (this.currentTab === 'home') this.renderHome();
        }).catch(e => {
            console.warn('[Weibo refresh]', e);
            Utils.showToast(I18n.t('weibo.refresh_failed', '刷新失败：') + (e?.message || 'API 调用出错'), 5000);
        }).finally(() => {
            this._refreshing = false;
            this.renderTopBar();   // 恢复刷新键
        });
        this._maybeSeedHotsearch('').catch(() => {});
    },

    // ========== Tab 1: 首页（关注 / 推荐 双流） ==========

    renderHome() {
        const screen = document.getElementById('weiboTabHome');
        if (!screen) return;
        const sub = this._homeSubTab || 'follow';
        const followed = this._getFollowedNpcIds();
        const posts = (AppState.data.weiboData?.posts || []);

        // v2.73.9: 排除从搜索结果迁移过来的 post（_fromSearch=true）— 这些只在「我的赞」可见、不污染主 feed
        const visiblePosts = posts.filter(p => !p._fromSearch);
        let list;
        if (sub === 'follow') {
            list = visiblePosts.filter(p => p.npcId === null || followed.includes(p.npcId));
        } else {
            list = [...visiblePosts].sort((a, b) => {
                const verifiedBonus = (this._npcVerified(b.npcId) ? 10 : 0) - (this._npcVerified(a.npcId) ? 10 : 0);
                const likeWeight = ((b.stats?.likes || 0) - (a.stats?.likes || 0)) / 100;
                return (b.createdAt - a.createdAt) + verifiedBonus + likeWeight;
            });
        }

        const subTabs = `
            <div class="wb-home-subtabs">
                <button class="wb-subtab ${sub === 'follow' ? 'active' : ''}" data-sub="follow">${I18n.t('weibo.home_follow', '关注')}</button>
                <button class="wb-subtab ${sub === 'recommend' ? 'active' : ''}" data-sub="recommend">${I18n.t('weibo.home_recommend', '推荐')}</button>
            </div>
        `;

        const empty = sub === 'follow' && list.length === 0
            ? `<div class="wb-home-empty wb-home-empty-link" id="wbHomeEmptyLink"><span>${I18n.t('weibo.home_empty_follow', '刷光了，去看看更多热门内容吧 →')}</span></div>`
            : '';

        const cards = list.map(p => this._renderPostCard(p)).join('');

        screen.innerHTML = subTabs + empty + `<div class="wb-feed">${cards || ''}</div>`;

        screen.querySelectorAll('.wb-subtab').forEach(btn => {
            btn.onclick = () => {
                this._homeSubTab = btn.dataset.sub;
                this.renderHome();
            };
        });
        // 空状态提示条 → 发现页「热门」
        const emptyLink = document.getElementById('wbHomeEmptyLink');
        if (emptyLink) emptyLink.onclick = () => this._openDiscoverSub('popular');
        this._bindCardActions(screen);
    },

    // 跳到发现页的某个子标签（首页空状态、榜单、超话社区入口共用）
    _openDiscoverSub(sub) {
        this._discoverSubTab = sub;
        this.switchTab('discover');
    },

    _getFollowedNpcIds() {
        return (AppState.data.weiboData?.fanFriends || []).filter(f => f.followed).map(f => f.id);
    },

    _npcVerified(npcId) {
        if (!npcId) return false;
        const npc = (AppState.data.weiboData?.fanFriends || []).find(f => f.id === npcId);
        return npc?.verified === true;
    },

    _renderPostCard(post) {
        const account = this._getPostAuthor(post);
        if (!account) return '';

        const time = this._formatTime(post.createdAt);
        const verifiedBadge = (account.verified || account.isVerified) ? '<span class="wb-v-badge">V</span>' : '';
        const sourceText = post.source || I18n.t('weibo.source_web', '微博网页版');

        const typeBadge = this._typeBadge(post.type);
        const body = this._renderPostBody(post);
        const stats = post.stats || { likes: 0, comments: 0, reposts: 0 };

        const followBtnHtml = (post.npcId && !this._isFollowed(post.npcId))
            ? `<button class="wb-follow-btn" data-npc-id="${this._escapeHtml(post.npcId)}">${I18n.t('weibo.btn_follow', '关注')}</button>`
            : '';
        // 名册里对得上的 NPC：头像和名字可点进 TA 的主页
        const npcAttr = this._npcLinkAttr(post.npcId);

        return `
            <div class="wb-post-card" data-post-id="${this._escapeHtml(post.id)}" data-type="${this._escapeHtml(post.type || '')}">
                <div class="wb-post-head">
                    <div class="wb-avatar${npcAttr ? ' wb-npc-link' : ''}"${npcAttr} style="background:${account.avatarColor || '#888'}">${this._escapeHtml((account.avatarLetter || account.name || '?')[0])}</div>
                    <div class="wb-post-meta">
                        <div class="wb-post-name"><span class="${npcAttr ? 'wb-npc-link' : ''}"${npcAttr}>${this._escapeHtml(account.name)}</span> ${verifiedBadge}</div>
                        <div class="wb-post-sub">${time} · ${this._escapeHtml(sourceText)}</div>
                    </div>
                    ${followBtnHtml}
                </div>
                ${typeBadge}
                <div class="wb-post-body">${body}</div>
                <div class="wb-post-actions">
                    <button class="wb-act wb-act-like ${this._isLikedByMe(post.id) ? 'wb-act-liked' : ''}" data-act="like">
                        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.28a2 2 0 0 0 2-1.7l1.38-9a2 2 0 0 0-2-2.3zM7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3"/></svg>
                        <span>${stats.likes || ''}</span>
                    </button>
                    <button class="wb-act wb-act-comment" data-act="comment">
                        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
                        <span>${stats.comments || ''}</span>
                    </button>
                    <button class="wb-act wb-act-repost" data-act="repost">
                        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>
                        <span>${stats.reposts || ''}</span>
                    </button>
                    <button class="wb-act wb-act-share" data-act="share">
                        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><polyline points="16 6 12 2 8 6"/><line x1="12" y1="2" x2="12" y2="15"/></svg>
                    </button>
                </div>
            </div>
        `;
    },

    _getPostAuthor(post) {
        if (post.npcId) {
            return (AppState.data.weiboData?.fanFriends || []).find(f => f.id === post.npcId);
        }
        // 个人账号（wd.accounts）→ fan_friend（wd.fanFriends）→ 放送局官方 NPC（broadcast.officialNpcs）
        // 用户用官方账号发博时 accountId 指向 broadcast.officialNpcs、之前漏了这个 fallback 导致主页空白
        const acc = (AppState.data.weiboData?.accounts || []).find(a => a.id === post.accountId);
        if (acc) return acc;
        const fan = (AppState.data.weiboData?.fanFriends || []).find(f => f.id === post.accountId);
        if (fan) return fan;
        const offNpc = (AppState.data.broadcast?.officialNpcs || []).find(n => n.id === post.accountId);
        if (offNpc) {
            // 返回 acc-like 对象，跟 _getCurrentAccount 内的 official_broadcast 分支保持一致
            return {
                id: offNpc.id,
                name: offNpc.name || offNpc.role || '官方',
                handle: offNpc.handle || ('official_' + (offNpc.id || '').slice(0, 6)),
                avatarLetter: ((offNpc.name || offNpc.role || 'O') + '')[0],
                avatarColor: '#ff8200',
                isVerified: true,
                verified: true,
                officialRole: offNpc.role
            };
        }
        // 搜索结果博文（_searchResults 池）/ 已点赞迁移到 wd.posts 的搜索结果（_fromSearch=true）
        // 这类博文没有 npcId / accountId，只有 authorName / authorHandle，合成 acc-like 对象
        if (post.authorName) {
            return {
                id: 'virtual-' + (post.id || ''),
                name: post.authorName,
                handle: post.authorHandle || ('user_' + String(post.id || '').slice(-4)),
                avatarLetter: (post.authorName + '')[0],
                avatarColor: this._colorFromString(post.authorName),
                isVerified: false,
                verified: false,
                followerCount: post.authorFollowerCount || 0
            };
        }
        return null;
    },

    _isFollowed(npcId) {
        return this._getFollowedNpcIds().includes(npcId);
    },

    // 名册（wd.fanFriends）里的 NPC；随机昵称的评论者、搜索结果的虚拟作者都对不上
    _rosterNpc(npcId) {
        if (!npcId) return null;
        return (AppState.data.weiboData?.fanFriends || []).find(f => f.id === npcId) || null;
    },

    // 可点进 NPC 主页的属性串（对不上名册返回空串）
    _npcLinkAttr(npcId) {
        return this._rosterNpc(npcId) ? ` data-npc-link="${this._escapeHtml(npcId)}"` : '';
    },

    _typeBadge(type) {
        // 微博平台无 type badge — 真实代购 / 拼团靠作品 tag (#作品名#) 宣传、不靠平台徽章
        // 情报 / 拼团 / 代购都由内容前缀 / hashtag 自然区分、保留函数空壳兼容老调用点
        return '';
    },

    _renderPostBody(post) {
        // 先在原文上切出 #话题#、再分段转义（先转义再找 # 会把单引号的 &#39; 误当话题开头）
        const content = String(post.content || '').split(/(#[^#\n]+#)/g).map((seg, i) => {
            if (i % 2) return `<span class="wb-topic-link" data-topic="${this._escapeHtml(seg.slice(1, -1))}">${this._escapeHtml(seg)}</span>`;
            return this._escapeHtml(seg).replace(/@(\S+)/g, '<span class="wb-mention">@$1</span>');
        }).join('');

        let extras = '';
        if (post.type === 'long' && post.longContent) {
            // v2.73.0 lofter 联动：关联的 lofter 文章还在 → 渲染「全文」行、点击跳 lofter 详情
            // 没有关联文章（或文章已不存在）就不渲染这一行，避免出现点了没去处的链接
            const lofterId = post.linkedLofterArticleId;
            const lofterOk = lofterId && typeof Lofter !== 'undefined'
                && (AppState.data.lofterData?.articles || []).some(a => a.id === lofterId);
            if (lofterOk) extras += `<div class="wb-long-link" data-lofter-id="${this._escapeHtml(lofterId)}"><span>${I18n.t('weibo.long_full_text', '全文')} →</span> <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg> <span>${I18n.t('weibo.long_web_link', '网页链接')}</span></div>`;
        }
        if (post.type === 'image' && post.images?.length) {
            // v2.312 画手配图：有 image 的帖用图框（图回来后原地替换）
            const frame = (post.image && typeof CnImage !== 'undefined') ? CnImage.frameHtml('weibo', post, 'post') : '';
            const grid = post.images.slice(0, 9).map(_ => '<div class="wb-img-placeholder"></div>').join('');
            extras += frame || `<div class="wb-img-grid wb-img-grid-${Math.min(post.images.length, 9)}">${grid}</div>`;
        }
        // v2.72.7: 转发链渲染（支持三种 quote 来源、可叠加中间链）
        // ① post.repostId 指向 wd.posts 里的真原博（用户主动转发或老数据）
        // ② post.repostQuote { author, content } 虚拟原博（LLM 生成、原博不在 wd.posts）
        // ③ post.repostChain [{author, content}] 中间转发者快照（按倒序：最新在前最早在后）
        if (post.type === 'repost') {
            const chainHtml = (post.repostChain || []).map(c =>
                `<div class="wb-repost-chain-item">//@${this._escapeHtml(c.author || '?')}: ${this._escapeHtml(c.content || '')}</div>`
            ).join('');
            let originHtml = '';
            if (post.repostId) {
                const orig = (AppState.data.weiboData?.posts || []).find(p => p.id === post.repostId);
                if (orig) {
                    const origAuthor = this._getPostAuthor(orig);
                    originHtml = `<div class="wb-repost-origin"><span class="wb-repost-origin-author">@${this._escapeHtml(origAuthor?.name || '?')}</span>: ${this._escapeHtml(orig.content)}</div>`;
                }
            } else if (post.repostQuote && post.repostQuote.author) {
                originHtml = `<div class="wb-repost-origin"><span class="wb-repost-origin-author">@${this._escapeHtml(post.repostQuote.author)}</span>: ${this._escapeHtml(post.repostQuote.content || '')}</div>`;
            }
            if (chainHtml || originHtml) {
                extras += `<div class="wb-repost-quote">${chainHtml}${originHtml}</div>`;
            }
        }
        return content + extras;
    },

    // 收口：转发 Utils.escapeHtml；String(s) 保留原 null→"null" 行为
    _escapeHtml(s) {
        return Utils.escapeHtml(String(s));
    },

    _formatTime(ts) {
        if (!ts) return '';
        const diff = Date.now() - ts;
        if (diff < 60_000) return I18n.t('weibo.time_just_now', '刚刚');
        if (diff < 3600_000) return Math.floor(diff / 60_000) + I18n.t('weibo.time_min_ago', '分钟前');
        if (diff < 86400_000) return Math.floor(diff / 3600_000) + I18n.t('weibo.time_hr_ago', '小时前');
        const d = new Date(ts);
        return `${d.getMonth() + 1}-${d.getDate()}`;
    },

    _bindCardActions(scope) {
        if (!scope) return;
        scope.querySelectorAll('.wb-act-like').forEach(btn => {
            btn.onclick = (e) => {
                e.stopPropagation();
                const card = e.target.closest('.wb-post-card');
                const postId = card?.dataset.postId;
                this._handleLike(postId);
            };
        });
        scope.querySelectorAll('.wb-follow-btn').forEach(btn => {
            btn.onclick = (e) => {
                e.stopPropagation();
                const npcId = btn.dataset.npcId;
                this._toggleFollow(npcId);
            };
        });
        scope.querySelectorAll('.wb-long-link').forEach(el => {
            el.onclick = (e) => {
                e.stopPropagation();
                // v2.73.0 lofter 联动：跳 lofter 详情（无关联文章时这一行不会渲染）
                const lofterId = el.dataset.lofterId;
                if (!lofterId || typeof Lofter === 'undefined') return;
                Navigation.goTo('lofter');
                setTimeout(() => Lofter.openArticleDetail(lofterId), 100);
            };
        });
        // 卡片本体点击 → 进详情页（act / follow / long-link 按钮已 stopPropagation 不会触发）
        scope.querySelectorAll('.wb-post-card').forEach(card => {
            card.onclick = (e) => {
                // 兜底：万一某个内部 a/button 没 stopPropagation、跳过
                if (e.target.closest('button, a, .wb-topic-link, .wb-npc-link')) return;
                const postId = card.dataset.postId;
                if (postId) this.openPostDetail(postId);
            };
        });
        // 评论 / 分享按钮跳详情（comment 是最常见入口）
        scope.querySelectorAll('.wb-act-comment').forEach(btn => {
            btn.onclick = (e) => {
                e.stopPropagation();
                const card = e.target.closest('.wb-post-card');
                const postId = card?.dataset.postId;
                if (postId) this.openPostDetail(postId);
            };
        });
        // 转发：打开发微博页、带着被转的这条（转发不触发 NPC 互动、不调模型）
        scope.querySelectorAll('.wb-act-repost').forEach(btn => {
            btn.onclick = (e) => {
                e.stopPropagation();
                const card = e.target.closest('.wb-post-card');
                const postId = card?.dataset.postId;
                if (postId) this.openComposer(null, { repostOf: postId });
            };
        });
        // v2.181.0 修：分享图标此前完全没绑定、点击静默无反应，补上跟转发一致的诚实仿真占位 toast
        scope.querySelectorAll('.wb-act-share').forEach(btn => {
            btn.onclick = (e) => {
                e.stopPropagation();
                Utils.showToast(I18n.t('weibo.toast_share_placeholder', '仿真按钮、分享功能暂未开放'));
            };
        });
        this._bindInlineLinks(scope);
    },

    // 正文里的 #话题# → 对应超话；名册 NPC 的头像／名字 → NPC 主页（卡片、详情页、评论区共用）
    _bindInlineLinks(scope) {
        if (!scope) return;
        scope.querySelectorAll('.wb-topic-link').forEach(el => {
            el.onclick = (e) => {
                e.stopPropagation();
                this._openTopicByTag(el.dataset.topic);
            };
        });
        scope.querySelectorAll('.wb-npc-link').forEach(el => {
            el.onclick = (e) => {
                e.stopPropagation();
                this.openNpcProfile(el.dataset.npcLink);
            };
        });
    },

    // 话题文字 → 超话：认超话名、超话 id、去掉书名号后的名字（与 _postInTopic 同口径）
    _findTopicByTag(tag) {
        const t = String(tag || '').trim();
        if (!t) return null;
        const key = this._topicKey(t);
        return (AppState.data.weiboData?.topics || []).find(tp =>
            tp.name === t || tp.id === t || (!!key && this._topicKey(tp.name) === key)
        ) || null;
    },

    _openTopicByTag(tag) {
        const topic = this._findTopicByTag(tag);
        if (!topic) {
            Utils.showToast(I18n.t('weibo.topic_not_found', '还没有这个超话'));
            return;
        }
        this.openTopic(topic.id);
    },

    // ========== 微博详情页（仿真真微博点开博文看完整内容 + 评论）==========
    // 数据流：notifications.comments[] 按 postId 过滤即可、NPC 反应评论已经入这个数组
    // 新增字段：post.replies 存批量生成时附带的 reply（NPC 发博时同步带 2-3 条评论、仿真感）

    openPostDetail(postId, sortBy = 'hot') {
        const wd = AppState.data.weiboData;
        if (!wd) return;
        // 先在主时间线找、找不到去搜索结果池找（搜索结果点赞前的 transient post）
        let post = (wd.posts || []).find(p => p.id === postId);
        let isSearchResult = false;
        if (!post) {
            post = (this._searchResults || []).find(p => p.id === postId);
            isSearchResult = !!post;
        }
        if (!post) return;

        const author = this._getPostAuthor(post);
        if (!author) return;
        this._detailPostId = postId;

        // 浏览记录：只记存档里的微博（搜索结果没点赞／评论前是临时的、不进记录）
        if (!isSearchResult) this._recordBrowse(postId);

        const time = this._formatTime(post.createdAt);
        const verifiedBadge = (author.verified || author.isVerified) ? '<span class="wb-v-badge">V</span>' : '';
        const body = this._renderPostBody(post);
        const stats = post.stats || { likes: 0, comments: 0, reposts: 0 };

        // 评论赞数理顺：没存过赞数的评论在第一次显示时定一个数并写回数据，之后固定
        if (this._fillMissingCommentLikes(post) && !isSearchResult) Utils.saveData();
        const likedCommentIds = new Set(wd.myLikedCommentIds || []);

        // 评论数据：① post.replies（批量生成时附带、用户自己的评论和博主回复也在这里）② notifications.comments 里 postId 关联的（NPC 反应触发）
        const inlineReplies = (post.replies || []).map(r => ({
            id: r.id,
            fromNpcId: r.npcId,
            accountId: r.accountId || null,
            author: r.author,
            content: r.content,
            createdAt: r.createdAt || post.createdAt,
            likes: r.likes || 0,
            liked: likedCommentIds.has(r.id),
            replyToCommentId: r.replyToCommentId || null,
            isOpReply: !!r.isOpReply,
            source: 'inline'
        }));
        const reactionComments = (wd.notifications?.comments || [])
            .filter(c => c.postId === postId)
            .map(c => ({
                id: c.id,
                fromNpcId: c.fromNpcId,
                content: c.content,
                createdAt: c.createdAt,
                likes: c.likes || 0,
                liked: likedCommentIds.has(c.id),
                replyToCommentId: c.replyToCommentId || null,
                isOpReply: !!c.isOpReply,
                source: 'reaction'
            }));
        // v2.73.10: 按 (fromNpcId, content) 去重 — 同 NPC 在 inlineReply 和 reactionComment 都产生同款评论时（边缘情况）不重复显示
        // 只对有 NPC 身份的评论去重：路人评论 npcId 为空，两个路人都写「蹲」是两条不同的评论，不能藏掉
        const all = [...inlineReplies, ...reactionComments];
        const seen = new Set();
        const dedupedAll = all.filter(c => {
            if (!c.fromNpcId) return true;
            const key = `${c.fromNpcId}|${(c.content || '').slice(0, 40)}`;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
        });

        const commentList = dedupedAll.length > 0
            ? this._renderCommentTree(dedupedAll, sortBy)
            : `<div class="wb-detail-empty">${I18n.t('weibo.detail_no_comments', '还没有评论、来抢沙发吧')}</div>`;
        const totalCommentCount = dedupedAll.length;

        const followBtn = (post.npcId && !this._isFollowed(post.npcId))
            ? `<button class="wb-follow-btn" data-npc-id="${this._escapeHtml(post.npcId)}">${I18n.t('weibo.btn_follow', '关注')}</button>`
            : '';
        const npcAttr = this._npcLinkAttr(post.npcId);
        const sending = Utils.isLocked(this._commentLockKey(postId));

        const inner = `
            <div class="wb-modal-bar">
                <button class="wb-modal-close" id="wbDetailBack">‹</button>
                <div class="wb-modal-title">${I18n.t('weibo.detail_title', '微博正文')}</div>
                <span></span>
            </div>
            <div class="wb-modal-body wb-detail-body">
                <div class="wb-detail-head">
                    <div class="wb-avatar wb-avatar-lg${npcAttr ? ' wb-npc-link' : ''}"${npcAttr} style="background:${author.avatarColor || '#888'}">${this._escapeHtml((author.avatarLetter || author.name || '?')[0])}</div>
                    <div class="wb-detail-meta">
                        <div class="wb-detail-name"><span class="${npcAttr ? 'wb-npc-link' : ''}"${npcAttr}>${this._escapeHtml(author.name)}</span> ${verifiedBadge}</div>
                        <div class="wb-detail-sub">${time}</div>
                    </div>
                    ${followBtn}
                </div>
                <div class="wb-detail-content">${body}</div>
                <div class="wb-detail-stats-bar">
                    <span>${I18n.t('weibo.detail_likes', '赞')} ${stats.likes || 0}</span>
                    <span>${I18n.t('weibo.detail_comments', '评论')} ${totalCommentCount}</span>
                    <span>${I18n.t('weibo.detail_reposts', '转发')} ${stats.reposts || 0}</span>
                </div>
                <div class="wb-detail-comment-section">
                    <div class="wb-detail-comment-head">
                        <div class="wb-detail-section-title">${I18n.t('weibo.detail_comment_section', '评论')}</div>
                        <div class="wb-detail-sort-tabs">
                            <button class="wb-detail-sort ${sortBy === 'hot' ? 'active' : ''}" data-sort="hot">${I18n.t('weibo.detail_sort_hot', '按热度')}</button>
                            <button class="wb-detail-sort ${sortBy === 'time' ? 'active' : ''}" data-sort="time">${I18n.t('weibo.detail_sort_time', '按时间')}</button>
                        </div>
                    </div>
                    ${commentList}
                    <div class="wb-detail-more-wrap">
                        <button class="wb-detail-more-btn" id="wbDetailMoreCommentsBtn">${I18n.t('weibo.detail_more_comments', '＋ 加载更多评论')}</button>
                    </div>
                </div>
            </div>
            <div class="wb-dm-thread-input-bar wb-detail-comment-bar">
                <input type="text" id="wbDetailCommentInput" class="wb-dm-thread-input" placeholder="${I18n.t('weibo.detail_comment_placeholder', '写评论...')}" maxlength="300">
                <button class="wb-dm-thread-send" id="wbDetailCommentSend"${sending ? ' disabled' : ''}>${I18n.t('weibo.detail_comment_send', '发送')}</button>
            </div>
        `;

        const node = this._openSubScreen('wbPostDetailSubScreen', inner);
        if (!node) return;
        document.getElementById('wbDetailBack').onclick = () => this._closeSubScreen('wbPostDetailSubScreen');
        const followEl = node.querySelector('.wb-follow-btn');
        if (followEl) {
            followEl.onclick = (e) => {
                e.stopPropagation();
                this._toggleFollow(followEl.dataset.npcId);
                this._closeSubScreen('wbPostDetailSubScreen');
                this.openPostDetail(postId, sortBy);
            };
        }
        node.querySelectorAll('.wb-detail-sort').forEach(btn => {
            btn.onclick = (e) => {
                e.stopPropagation();
                const newSort = btn.dataset.sort;
                if (newSort === sortBy) return;
                this._closeSubScreen('wbPostDetailSubScreen');
                this.openPostDetail(postId, newSort);
            };
        });
        const moreBtn = document.getElementById('wbDetailMoreCommentsBtn');
        if (moreBtn) moreBtn.onclick = () => this._generateMoreCommentsForPost(postId, sortBy);
        this._bindInlineLinks(node);
        node.querySelectorAll('.wb-comment-like-btn').forEach(btn => {
            btn.onclick = (e) => {
                e.stopPropagation();
                this._toggleCommentLike(postId, btn.dataset.commentId, btn);
            };
        });
        const cInput = document.getElementById('wbDetailCommentInput');
        const cSend = document.getElementById('wbDetailCommentSend');
        const doSend = () => this._submitUserComment(postId, sortBy);
        if (cSend) cSend.onclick = doSend;
        if (cInput) cInput.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); doSend(); } };
        node.querySelectorAll('.wb-long-link').forEach(el => {
            el.onclick = () => {
                // v2.73.0 lofter 联动：跳 lofter 详情（无关联文章时这一行不会渲染）
                const lofterId = el.dataset.lofterId;
                if (!lofterId || typeof Lofter === 'undefined') return;
                this._closeSubScreen('wbPostDetailSubScreen');
                Navigation.goTo('lofter');
                setTimeout(() => Lofter.openArticleDetail(lofterId), 100);
            };
        });

        // 搜索结果博文首次打开：自动触发一次评论生成（如果还没有 replies）
        // 用 setTimeout 让渲染先完成、提示和按钮状态能正确展示
        if (isSearchResult && (!post.replies || post.replies.length === 0)) {
            setTimeout(() => this._generateMoreCommentsForPost(postId, sortBy), 80);
        }
    },

    // 评论树渲染：顶层评论按 sortBy（热度 / 时间）排序、嵌套子评论按 createdAt asc 排
    // v2.73.7: cycle 防御 — LLM 偶尔会让 A 回复 B、B 又回复 A、形成环、不防的话 _renderCommentNode 会无限递归栈溢出
    _renderCommentTree(comments, sortBy = 'hot') {
        const byId = new Map();
        const tops = [];
        const orphans = [];
        // 先建表（每条加 children 数组）
        comments.forEach(c => byId.set(c.id, Object.assign({}, c, { children: [] })));

        // cycle 检测 helper：算 targetId 的祖先链（顺着 replyToCommentId 一路向上）
        const ancestorsOf = (targetId) => {
            const seen = new Set();
            let cur = byId.get(targetId);
            while (cur && cur.replyToCommentId) {
                if (seen.has(cur.id)) break; // safety：祖先链上自己又出现、断
                seen.add(cur.id);
                cur = byId.get(cur.replyToCommentId);
            }
            return seen;
        };

        // 第二遍挂载：有 replyToCommentId 且能找到的进 children、否则作为顶层
        comments.forEach(c => {
            const node = byId.get(c.id);
            if (c.replyToCommentId && byId.has(c.replyToCommentId)) {
                // cycle 防御：本节点 c.id 不能已是 target 的祖先（否则挂载会形成环）
                if (ancestorsOf(c.replyToCommentId).has(c.id)) {
                    orphans.push(node);
                } else {
                    byId.get(c.replyToCommentId).children.push(node);
                }
            } else if (c.replyToCommentId) {
                // 孤儿（parent 不在当前评论池）：当顶层处理
                orphans.push(node);
            } else {
                tops.push(node);
            }
        });
        const allTops = [...tops, ...orphans];
        if (sortBy === 'hot') {
            allTops.sort((a, b) => (b.likes || 0) - (a.likes || 0) || (b.createdAt || 0) - (a.createdAt || 0));
        } else {
            allTops.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
        }
        // 嵌套子评论按时间升序（按楼层先后）
        allTops.forEach(t => t.children.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0)));
        return allTops.map(t => this._renderCommentNode(t, 0)).join('');
    },

    // v2.73.7: depth 上限作为 safety net — 即使 cycle 检测漏掉边界情况、也不会无限递归
    _renderCommentNode(node, depth) {
        const row = this._renderCommentRow(node, depth);
        if (depth >= 6) return row;
        if (!node.children || node.children.length === 0) return row;
        const childrenHtml = node.children.map(ch => this._renderCommentNode(ch, depth + 1)).join('');
        return row + `<div class="wb-comment-children">${childrenHtml}</div>`;
    },

    _renderCommentRow(comment, depth = 0) {
        const fan = this._rosterNpc(comment.fromNpcId);
        // 用户自己写的评论：按账号显示（个人账号 / 官方账号都能对上）
        const acc = !fan && comment.accountId ? this._getPostAuthor({ accountId: comment.accountId }) : null;
        // 优先级：fanFriend → 用户账号 → comment.author（批量 inline reply 自带的随机昵称）→ 已注销
        const name = fan?.name || acc?.name || comment.author || I18n.t('weibo.comment_unknown_user', '已注销用户');
        const colorBg = fan?.avatarColor || acc?.avatarColor || this._colorFromString(name);
        const time = this._formatTime(comment.createdAt);
        const likes = comment.likes || 0;
        const likeBtn = `<button class="wb-comment-like-btn${comment.liked ? ' wb-comment-liked' : ''}" data-comment-id="${this._escapeHtml(comment.id)}" aria-label="like"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.28a2 2 0 0 0 2-1.7l1.38-9a2 2 0 0 0-2-2.3zM7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3"/></svg><span class="wb-comment-like-num">${likes > 0 ? likes : ''}</span></button>`;
        const opBadge = comment.isOpReply
            ? `<span class="wb-comment-op-badge">${I18n.t('weibo.comment_op_badge', '博主')}</span>`
            : '';
        // 只有对得上名册的 NPC 可点进主页
        const npcAttr = fan ? this._npcLinkAttr(fan.id) : '';
        return `
            <div class="wb-comment-row" data-depth="${depth}">
                <div class="wb-avatar wb-avatar-sm${npcAttr ? ' wb-npc-link' : ''}"${npcAttr} style="background:${colorBg}">${this._escapeHtml((name || '?')[0])}</div>
                <div class="wb-comment-content">
                    <div class="wb-comment-name"><span class="${npcAttr ? 'wb-npc-link' : ''}"${npcAttr}>${this._escapeHtml(name)}</span> ${opBadge}</div>
                    <div class="wb-comment-text">${this._escapeHtml(comment.content)}</div>
                    <div class="wb-comment-foot">
                        <span class="wb-comment-time">${time}</span>
                        ${likeBtn}
                    </div>
                </div>
            </div>
        `;
    },

    // 没存过赞数的评论（老数据）：第一次显示时定一个数写回。返回是否改了数据
    _fillMissingCommentLikes(post) {
        if (!post) return false;
        let changed = false;
        (post.replies || []).forEach(r => {
            if (r && typeof r.likes !== 'number') { r.likes = this._stableSmallInt(r.id || r.content, 8); changed = true; }
        });
        (AppState.data.weiboData?.notifications?.comments || []).forEach(c => {
            if (c && c.postId === post.id && typeof c.likes !== 'number') { c.likes = this._stableSmallInt(c.id, 8); changed = true; }
        });
        return changed;
    },

    // 按 id 找评论：先看博文自带的 replies、再看 NPC 反应评论（notifications.comments）
    _findComment(post, commentId) {
        if (!post || !commentId) return null;
        const inline = (post.replies || []).find(r => r.id === commentId);
        if (inline) return inline;
        return (AppState.data.weiboData?.notifications?.comments || []).find(c => c.id === commentId && c.postId === post.id) || null;
    },

    // 评论点赞：数字 ±1、状态记在 wd.myLikedCommentIds；按钮就地更新、不重画整页
    _toggleCommentLike(postId, commentId, btnEl = null) {
        const wd = AppState.data.weiboData;
        if (!wd || !commentId) return;
        // 搜索结果里的博文先存进存档（同点赞微博的做法）
        const post = this._ensurePostStored(postId);
        const comment = this._findComment(post, commentId);
        if (!comment) return;
        if (!Array.isArray(wd.myLikedCommentIds)) wd.myLikedCommentIds = [];
        if (typeof comment.likes !== 'number') comment.likes = 0;
        const idx = wd.myLikedCommentIds.indexOf(commentId);
        const nowLiked = idx < 0;
        if (nowLiked) { wd.myLikedCommentIds.push(commentId); comment.likes++; }
        else { wd.myLikedCommentIds.splice(idx, 1); comment.likes = Math.max(0, comment.likes - 1); }
        Utils.saveData();
        if (btnEl) {
            btnEl.classList.toggle('wb-comment-liked', nowLiked);
            const num = btnEl.querySelector('.wb-comment-like-num');
            if (num) num.textContent = comment.likes > 0 ? String(comment.likes) : '';
        }
        return nowLiked;
    },

    // 搜索结果是临时数据：要点赞／评论／转发时搬进 wd.posts（带 _fromSearch、不进首页流）。返回存档里的那条
    _ensurePostStored(postId) {
        const wd = AppState.data.weiboData;
        if (!wd) return null;
        wd.posts = wd.posts || [];
        const stored = wd.posts.find(p => p.id === postId);
        if (stored) return stored;
        const sr = (this._searchResults || []).find(p => p.id === postId);
        if (!sr) return null;
        const post = Object.assign({}, sr, { _fromSearch: true, replies: sr.replies || [] });
        wd.posts.push(post);
        // 临时池里换成同一个对象，之后的改动两边一致
        const i = this._searchResults.indexOf(sr);
        if (i >= 0) this._searchResults[i] = post;
        return post;
    },

    _commentLockKey(postId) {
        return 'weibo-comment-' + postId;
    },

    // 写评论：用户的评论先落到 post.replies；不是用户自己的博时、博主回一句（只在这里调 1 次模型）
    async _submitUserComment(postId, sortBy = 'hot') {
        const input = document.getElementById('wbDetailCommentInput');
        const text = (input?.value || '').trim();
        if (!text) return;
        const lockKey = this._commentLockKey(postId);
        if (Utils.isLocked(lockKey)) {
            Utils.showToast(I18n.t('weibo.comment_sending', '博主正在回复、请稍候'));
            return;
        }
        const wd = AppState.data.weiboData;
        const post = this._ensurePostStored(postId);
        const acc = this._getCurrentAccount();
        if (!post || !acc) return;
        const isUserPost = this._isUserPost(post);
        // 当前账号就是这条博的作者（比如切到 NPC 账号评论自己）也不让 AI 代回
        const selfAuthored = isUserPost || (post.npcId && post.npcId === acc.id) || (post.accountId && post.accountId === acc.id);

        const mine = {
            id: 'cm_' + this._uuid(),
            npcId: null,
            accountId: acc.id,
            author: acc.name,
            content: text,
            createdAt: Date.now(),
            likes: 0,
            replyToCommentId: null,
            isOpReply: false,
            isMine: true
        };
        post.replies = post.replies || [];
        post.replies.push(mine);
        post.stats = post.stats || { likes: 0, comments: 0, reposts: 0 };
        post.stats.comments = (post.stats.comments || 0) + 1;
        Utils.saveData();
        if (input) input.value = '';

        if (selfAuthored) {
            this._rerenderDetailIfOpen(postId, sortBy);
            return { mine, reply: null };
        }

        let reply = null;
        await Utils.withLock(lockKey, async () => {
            this._rerenderDetailIfOpen(postId, sortBy);   // 发送键置灰
            let text2 = null;
            try {
                text2 = await this._generateOpReply(post, mine.content);
            } catch (e) {
                console.warn('[Weibo op reply]', e);
            }
            if (!text2) {
                Utils.showToast(I18n.t('weibo.comment_reply_failed', '博主暂时没有回复'));
                return;
            }
            const author = this._getPostAuthor(post);
            reply = {
                id: 'cm_' + this._uuid(),
                npcId: post.npcId || null,
                author: author?.name || '',
                content: text2,
                createdAt: Date.now(),
                likes: 0,
                replyToCommentId: mine.id,
                isOpReply: true
            };
            post.replies.push(reply);
            post.stats.comments = (post.stats.comments || 0) + 1;
            Utils.saveData();
        });
        this._rerenderDetailIfOpen(postId, sortBy);
        return { mine, reply };
    },

    // 博主回复用户评论的提示词：短、中性口径
    async _generateOpReply(post, userText) {
        const author = this._getPostAuthor(post);
        const name = author?.name || '博主';
        const npc = this._rosterNpc(post.npcId);
        const tags = npc && Array.isArray(npc.contentTags) ? npc.contentTags : [];
        const who = npc
            ? `你是中国微博用户「${npc.name}」(@${npc.handle})、type=${npc.type || 'daily_fan'}、简介：${npc.bio || ''}${tags.length ? '、偏好：' + tags.join('、') : ''}。`
            : `你是中国微博用户「${name}」。`;
        const imgBrief = (typeof CnImage !== 'undefined') ? CnImage.briefOf(post) : '';
        const prompt = `${who}

【世界观】
${this._getWorldContext() || '（未设定）'}
${this._snsRulesBlock()}${this._getMerchGate().promptGateText}

你发了一条微博：
${String(post.content || '').slice(0, 300)}
${imgBrief ? `【配图】图上画的是：${imgBrief}（可以说到画面，但不编这里没写的细节；不是每条评论都要提图）\n` : (post.images || []).length ? '（这条博带了图、但不要描述图里的具体内容）\n' : ''}
有人在评论区说：「${String(userText || '').slice(0, 200)}」
请以博主的身份回复这条评论、按你的人设和这条博的内容来。
【铁律】必须使用简体中文输出。严禁繁体字、严禁日语、严禁英语整句。
直接输出回复文字、不要引号、不要 prefix。`;
        const raw = await this._callLLM(prompt, { temperature: 0.9 });
        return this._cleanShortReply(raw, name);
    },

    // 详情页还开着这条博时重画（保持它在子页面叠放顺序里的位置）
    _rerenderDetailIfOpen(postId, sortBy = 'hot') {
        if (this._detailPostId !== postId) return;
        this._rerenderSubScreenInPlace('wbPostDetailSubScreen', () => this.openPostDetail(postId, sortBy));
    },

    // 重画一个已打开的子页面、但不把它挪到最上层（下面有别的页面叠着时不盖住它们）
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

    // ========== 搜索（v2.72.0 → v2.72.1 重写）==========
    // 推特同款模式：输入关键词 + 回车 → 调 1 次 LLM 生成 5-7 条与该词相关的虚拟微博
    // 结果存 this._searchResults（不污染 wd.posts、独立池）
    // 顶部显示「相关超话」入口（如果命中现有 topics）+ 下方显示生成的搜索结果微博
    // 关键词触发点：① 直接输入回车 ② 点击推荐热搜 ③ 点击发现 tab 的热搜 item

    // hotType：从热搜点进来时带上热搜的类型（noise / platform 是和作品无关的大众热搜）
    openSearch(initialQuery = '', hotType = null) {
        const inner = `
            <div class="wb-search-bar">
                <button class="wb-modal-close" id="wbSearchBack">‹</button>
                <div class="wb-search-input-wrap">
                    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.35-4.35"/></svg>
                    <input id="wbSearchInput" class="wb-search-input" placeholder="${I18n.t('weibo.search_placeholder', '搜索关键词、回车开始搜索')}" value="${this._escapeHtml(initialQuery)}">
                    <button id="wbSearchClear" class="wb-search-clear" aria-label="clear" style="display:${initialQuery ? 'flex' : 'none'}">✕</button>
                </div>
                <button class="wb-search-go" id="wbSearchGo">${I18n.t('weibo.search_go', '搜索')}</button>
            </div>
            <div class="wb-modal-body wb-search-body" id="wbSearchResults"></div>
        `;
        const node = this._openSubScreen('wbSearchSubScreen', inner);
        if (!node) return;

        const input = document.getElementById('wbSearchInput');
        const clearBtn = document.getElementById('wbSearchClear');
        const goBtn = document.getElementById('wbSearchGo');

        document.getElementById('wbSearchBack').onclick = () => this._closeSubScreen('wbSearchSubScreen');
        clearBtn.onclick = () => {
            input.value = '';
            clearBtn.style.display = 'none';
            this._searchResults = null;
            this._searchQuery = '';
            this._renderSearchLanding();
            input.focus();
        };
        input.oninput = () => {
            clearBtn.style.display = input.value.trim() ? 'flex' : 'none';
        };
        input.onkeydown = (e) => {
            if (e.key === 'Enter') this._doSearch(input.value.trim());
        };
        goBtn.onclick = () => this._doSearch(input.value.trim());

        if (initialQuery) {
            // 带初始关键词进来（点击热搜 / 推荐超话）→ 立刻搜
            this._doSearch(initialQuery, hotType);
        } else {
            this._renderSearchLanding();
            setTimeout(() => input.focus(), 50);
        }
    },

    // 空 query 落地页：显示推荐热搜 + 热门超话作为发现入口
    _renderSearchLanding() {
        const container = document.getElementById('wbSearchResults');
        if (!container) return;
        const wd = AppState.data.weiboData;
        const hot = (wd.hotsearch || []).slice(0, 10);
        const topics = (wd.topics || []).slice(0, 8);
        container.innerHTML = `
            <div class="wb-search-section">
                <div class="wb-search-section-title">${I18n.t('weibo.search_recommend_hot', '推荐热搜')}</div>
                ${hot.length === 0
                    ? `<div class="wb-search-empty">${I18n.t('weibo.search_no_hot', '暂无热搜')}</div>`
                    : hot.map((h, i) => `
                        <div class="wb-search-hot-row" data-hot-title="${this._escapeHtml(h.title)}" data-hot-type="${this._escapeHtml(h.type || '')}">
                            <span class="wb-hot-rank ${i < 3 ? 'top' : ''}">${i + 1}</span>
                            <span class="wb-hot-title">${this._escapeHtml(h.title)}</span>
                            ${this._HOT_TAGS.includes(h.tag) ? `<span class="wb-hot-tag wb-hot-tag-${h.tag}">${h.tag === 'hot' ? I18n.t('weibo.hot_tag_hot', '热') : h.tag === 'new' ? I18n.t('weibo.hot_tag_new', '新') : I18n.t('weibo.hot_tag_boom', '爆')}</span>` : ''}
                        </div>
                    `).join('')}
            </div>
            <div class="wb-search-section">
                <div class="wb-search-section-title">${I18n.t('weibo.search_recommend_topic', '热门超话')}</div>
                ${topics.length === 0
                    ? `<div class="wb-search-empty">${I18n.t('weibo.search_no_topic', '暂无超话')}</div>`
                    : topics.map(t => this._renderSearchTopicRow(t)).join('')}
            </div>
        `;
        container.querySelectorAll('.wb-search-hot-row').forEach(el => {
            el.onclick = () => this._doSearch(el.dataset.hotTitle, el.dataset.hotType || null);
        });
        container.querySelectorAll('.wb-search-topic-row').forEach(el => {
            el.onclick = () => {
                this._closeSubScreen('wbSearchSubScreen');
                this.openTopic(el.dataset.topicId);
            };
        });
    },

    // 触发搜索：调 LLM 生成 5-7 条与关键词相关的虚拟微博
    async _doSearch(query, hotType = null) {
        const q = (query || '').trim();
        if (!q) return;
        const input = document.getElementById('wbSearchInput');
        if (input && input.value !== q) input.value = q;
        const clearBtn = document.getElementById('wbSearchClear');
        if (clearBtn) clearBtn.style.display = 'flex';

        this._searchQuery = q;
        const container = document.getElementById('wbSearchResults');
        if (!container) return;

        // in-flight guard 防双击触发并发 LLM
        if (this._searching) {
            Utils.showToast(I18n.t('weibo.search_in_progress', '正在搜索中、请稍候'), 1800);
            return;
        }
        this._searching = true;

        container.innerHTML = `
            <div class="wb-search-loading">
                <div class="wb-spinner"></div>
                <div class="wb-search-loading-text">${I18n.t('weibo.search_loading', '正在搜索「{q}」相关微博...').replace('{q}', this._escapeHtml(q))}</div>
            </div>
        `;

        try {
            this._searchResults = await this._generateSearchPosts(q, hotType);
            this._renderSearchResultsBody(q);
        } catch (err) {
            console.warn('[Weibo search] failed', err);
            container.innerHTML = `<div class="wb-search-empty">${I18n.t('weibo.search_failed', '搜索失败：')}${err?.message || ''}</div>`;
        } finally {
            this._searching = false;
        }
    },

    // LLM 生成搜索结果微博（推特 _generateSearchTweets 同款模式、改为中文圈语境）
    async _generateSearchPosts(query, hotType = null) {
        const cp = AppState.data.broadcast?.cpSettings || {};
        const worldCtx = this._getWorldContext();
        const merchGate = this._getMerchGate();
        const cleanQ = String(query || '').replace(/^#+|#+$/g, '').trim() || query;
        const isMassHot = hotType === 'noise' || hotType === 'platform';
        const types = ['fan_writer', 'fan_artist', 'cp_fan', 'daily_fan', 'info_station'].concat(merchGate.hasAnyGoods ? ['group_organizer', 'daigou'] : []);
        const scopeLine = isMassHot
            ? `- 「${cleanQ}」是和作品无关的大众热搜、搜索结果是普通网友在聊这件事；作者里可以有同人圈的人顺口提一句、但不要把每条都扯到作品和 CP 上`
            : `- 所有微博都与关键词「${cleanQ}」相关（内容里提到、或者围绕它展开）、各条的切入角度、冷热和篇幅拉开`;
        const prompt = `你在模拟中国微博的搜索结果页、用户搜索关键词：「${cleanQ}」
请生成 5-7 条与该关键词相关的虚拟微博。

【世界观背景】
${worldCtx}
${cp.productionName ? `主要作品：《${cp.productionName}》` : ''}
${cp.cpNickname ? `主要 CP：${cp.cpNickname}` : ''}
${this._snsRulesBlock()}
【内容要求】
${scopeLine}
- 可以带相关话题的 #超话# 引用、不必每条都带
- 画手（fan_artist）的帖会带一张配图、正文按配了图的样子写
${merchGate.promptGateText}

【生态底色】
- 中国微博、不是日本推特：半公开广场感、更吵、更碎、更快、情绪更外露
- 不是营销号、不是 AI 总结、不是宣传文案 — 是真实用户随手发
- 每个作者的用语、标点、长短、情绪各不相同、短帖也是常态

【底线】
- 不评判其他粉丝群体 / 不贬低其他作品（cp_fan 允许低浓度阴阳对家 CP、但不指向具体 NPC 真名、不要让结果变成撕逼）
- 不主动提及现实政治 / 性别议题

【铁律】必须使用简体中文输出。严禁繁体字、严禁日语整句、严禁英语整句。

【严格输出格式】对每条微博用 ---SWEIBO--- 分隔：
---SWEIBO---
NAME: [作者昵称、中文圈风格]
HANDLE: [拼音或英文短词、不要 @ 前缀]
TYPE: [${types.join(' / ')} 之一]
FOLLOWER: [粉丝数、100-50000 之间]
CONTENT:
[微博正文、多行均可]
LIKES: [点赞数、与粉丝数和内容相关性匹配]
COMMENTS: [评论数]
REPOSTS: [转发数]

输出 5-7 条。不要输出 JSON、不要 markdown 代码块、不要 prefix、不要其他说明文字。`;

        const raw = await this._callLLM(prompt);
        return this._parseSearchPosts(raw);
    },

    _parseSearchPosts(text) {
        if (!text) return [];
        const blocks = text.split(/---\s*SWEIBO\s*---/i).map(s => s.trim()).filter(Boolean);
        const now = Date.now();
        return blocks.map((block, i) => {
            // 字段：容忍行首空格、**加粗**、全角冒号；值为空时不跨行
            const field = (key) => {
                const m = block.match(new RegExp('^\\s*\\**' + key + '\\**\\s*[:：]\\**[ \\t]*(.*)$', 'm'));
                return m ? m[1].replace(/\*+$/, '').trim() : '';
            };
            const num = (key, fallback) => {
                const v = parseInt(field(key).replace(/[^\d]/g, ''), 10);
                return Number.isFinite(v) ? v : fallback;
            };
            const name = field('NAME').replace(/\*/g, '').trim() || '匿名用户';
            const handle = field('HANDLE').replace(/^@/, '') || 'user_' + i;
            const rawType = field('TYPE').replace(/^\[|\]$/g, '') || 'daily_fan';
            const type = ['fan_writer', 'fan_artist', 'cp_fan', 'daily_fan', 'info_station', 'group_organizer', 'daigou'].includes(rawType) ? rawType : 'daily_fan';
            const fcRaw = num('FOLLOWER', 1000);
            const fc = Math.max(100, Math.min(100000, fcRaw || 1000)); // v2.73.10: 上下限校验、防 LLM 输出 99999999 或 0 等异常值导致 stats 计算炸
            // 正文截到下一个统计字段为止（字段顺序不固定、可能是全角冒号）
            const contentMatch = block.match(/\**CONTENT\**\s*[:：]\**\s*([\s\S]*?)(?=\n\s*\**(?:LIKES|COMMENTS|REPOSTS)\**\s*[:：]|$)/i);
            const content = contentMatch ? contentMatch[1].trim() : '';
            if (!content) return null;
            const likes = num('LIKES', Math.floor(fc * 0.03));
            const comments = num('COMMENTS', Math.floor(fc * 0.01));
            const reposts = num('REPOSTS', Math.floor(fc * 0.005));
            // 画手的帖和主时间线一样带配图
            const isLong = type === 'fan_writer' && content.length > 150;
            return {
                id: 's_' + this._uuid(),
                source: 'search',
                authorName: name,
                authorHandle: handle,
                authorType: type,
                authorFollowerCount: fc,
                content,
                type: this._mapNpcTypeToPostType(type, isLong),
                images: type === 'fan_artist' ? ['placeholder'] : [],
                topicIds: this._extractTopicIds(content),
                createdAt: now - i * 3600000,
                stats: { likes, comments, reposts }
            };
        }).filter(Boolean);
    },

    // 渲染搜索结果：顶部「相关超话」入口 + 下方搜索结果微博卡片
    _renderSearchResultsBody(query) {
        const container = document.getElementById('wbSearchResults');
        if (!container) return;
        const wd = AppState.data.weiboData;
        const qLower = query.toLowerCase();

        // 命中现有超话作为「相关超话」入口
        const matchedTopics = (wd.topics || []).filter(t =>
            (t.name || '').toLowerCase().includes(qLower) ||
            (t.description || '').toLowerCase().includes(qLower)
        ).slice(0, 3);

        const topicSection = matchedTopics.length > 0
            ? `
                <div class="wb-search-section">
                    <div class="wb-search-section-title">${I18n.t('weibo.search_related_topic', '相关超话')}</div>
                    ${matchedTopics.map(t => this._renderSearchTopicRow(t)).join('')}
                </div>
            ` : '';

        const results = this._searchResults || [];
        const resultsSection = results.length > 0
            ? `
                <div class="wb-search-section">
                    <div class="wb-search-section-title">${I18n.t('weibo.search_results_for', '「{q}」的相关微博').replace('{q}', this._escapeHtml(query))}</div>
                    <div class="wb-feed">${results.map(p => this._renderSearchResultCard(p)).join('')}</div>
                </div>
            `
            : `<div class="wb-search-empty">${I18n.t('weibo.search_no_result', '没有找到相关内容')}</div>`;

        container.innerHTML = topicSection + resultsSection;

        container.querySelectorAll('.wb-search-topic-row').forEach(el => {
            el.onclick = () => {
                this._closeSubScreen('wbSearchSubScreen');
                this.openTopic(el.dataset.topicId);
            };
        });
        // 统一走 _bindCardActions：绑定 like / follow / long-link + 卡片整体点击进详情页
        // _handleLike 内部跨池查找（wd.posts → _searchResults 迁移）、所以搜索结果卡片的 like 也自动 work
        this._bindCardActions(container);
    },

    // 搜索结果卡片（独立 schema、不复用 _renderPostCard 因为没有 npcId）
    _renderSearchResultCard(post) {
        const time = this._formatTime(post.createdAt);
        const colorBg = this._colorFromString(post.authorName || 'X');
        const body = this._renderPostBody(post);
        const stats = post.stats || { likes: 0, comments: 0, reposts: 0 };
        const liked = this._isLikedByMe(post.id);
        const fcStr = post.authorFollowerCount >= 10000
            ? Math.round(post.authorFollowerCount / 1000) / 10 + 'w'
            : post.authorFollowerCount;

        return `
            <div class="wb-post-card wb-search-result-card" data-post-id="${this._escapeHtml(post.id)}">
                <div class="wb-post-head">
                    <div class="wb-avatar" style="background:${colorBg}">${(post.authorName || '?')[0]}</div>
                    <div class="wb-post-meta">
                        <div class="wb-post-name">${this._escapeHtml(post.authorName)}</div>
                        <div class="wb-post-sub">${fcStr} ${I18n.t('weibo.profile_followers', '粉丝')} · ${time}</div>
                    </div>
                </div>
                <div class="wb-post-body">${body}</div>
                <div class="wb-post-actions">
                    <button class="wb-act wb-act-like ${liked ? 'wb-act-liked' : ''}" data-act="like">
                        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.28a2 2 0 0 0 2-1.7l1.38-9a2 2 0 0 0-2-2.3zM7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3"/></svg>
                        <span>${stats.likes || ''}</span>
                    </button>
                    <button class="wb-act wb-act-comment" data-act="comment">
                        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
                        <span>${stats.comments || ''}</span>
                    </button>
                    <button class="wb-act wb-act-repost" data-act="repost">
                        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>
                        <span>${stats.reposts || ''}</span>
                    </button>
                </div>
            </div>
        `;
    },

    _renderSearchTopicRow(topic) {
        const iconChar = topic.type === 'production' ? '《》' : topic.type === 'cp' ? '✕' : '★';
        return `
            <div class="wb-search-topic-row" data-topic-id="${topic.id}">
                <div class="wb-topic-cover" style="background:${topic.coverColor || '#ff8200'}">${iconChar}</div>
                <div class="wb-search-topic-meta">
                    <div class="wb-search-topic-name">#${this._escapeHtml(topic.name)}#</div>
                    <div class="wb-search-topic-stats">${topic.memberCount || 0} ${I18n.t('weibo.topic_members', '成员')} · ${this._topicPostCount(topic)} ${I18n.t('weibo.topic_posts', '帖子')}</div>
                </div>
            </div>
        `;
    },

    // 超话实时帖子数（与 openTopic 详情页同源的 filter 条件）—— 列表渲染不再读静态 topic.postCount（恒为0的老字段、创建时留着兼容老存档）
    _topicPostCount(topic) {
        if (!topic) return 0;
        const wd = AppState.data.weiboData;
        return ((wd?.posts) || []).filter(p => this._postInTopic(p, topic)).length;
    },

    // 给 inline reply 的临时 commenter 名字生成稳定的头像底色（同名同色）
    _stableSmallInt(s, max) {
        let h = 0;
        const str = String(s || '');
        for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) >>> 0;
        return max > 0 ? h % max : 0;
    },

    _colorFromString(s) {
        const palette = ['#ff8200', '#ffb142', '#ff6b9d', '#a78bfa', '#5dd5c4', '#62b6cb', '#f6c89f', '#b899f0'];
        let h = 0;
        for (let i = 0; i < (s || '').length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
        return palette[h % palette.length];
    },

    // 点赞统一入口（主时间线卡片 / 搜索结果卡片 / 我的赞列表 都走这里）
    // 跨池查找：先 wd.posts、找不到去 _searchResults 找 → 迁移到 wd.posts（加 _fromSearch 标记）
    _handleLike(postId) {
        const wd = AppState.data.weiboData;
        if (!wd) return;
        wd.myLikedPostIds = wd.myLikedPostIds || [];
        wd.posts = wd.posts || [];

        // 搜索结果首次点赞：迁移到主时间线、加 _fromSearch 标志便于未来识别来源
        const migratedFromSearch = !wd.posts.some(p => p.id === postId);
        const post = this._ensurePostStored(postId);
        if (!post) return;
        post.stats = post.stats || { likes: 0, comments: 0, reposts: 0 };
        const idx = wd.myLikedPostIds.indexOf(postId);
        if (idx >= 0) {
            wd.myLikedPostIds.splice(idx, 1);
            post.stats.likes = Math.max(0, post.stats.likes - 1);
        } else {
            wd.myLikedPostIds.push(postId);
            post.stats.likes++;
            if (migratedFromSearch) {
                Utils.showToast(I18n.t('weibo.detail_liked_from_search', '✓ 已点赞、可在「我的赞」查看'));
            }
        }
        Utils.saveData();
        if (this.currentTab === 'home') this.renderHome();
        // v2.73.9: 搜索 sub-screen 重渲染条件改成 element 存在性（之前查 wb-active class、但 _openSubScreen 只设 wb-sub-screen 永远没加 wb-active、搜索结果点赞 UI 永远不刷新）
        if (document.getElementById('wbSearchSubScreen')) {
            const input = document.getElementById('wbSearchInput');
            if (input && input.value) this._renderSearchResultsBody(input.value);
        }
        // v2.73.10: 同步刷新其他打开的 sub-screen（之前只刷 home + search、topic / personal / myLikes 子屏点赞后 UI 不更新、要关闭重开才看到 ❤️ 高亮）
        // 就地重画：子页面互相叠着时（比如主页里点话题进超话）不把下面那层翻到最上面
        if (this._currentTopicId) {
            const tid = this._currentTopicId;
            this._rerenderSubScreenInPlace('wbTopicSubScreen', () => this.openTopic(tid));
        }
        this._rerenderSubScreenInPlace('wbPersonalModal', () => this.openPersonalPage());
        this._rerenderSubScreenInPlace('wbMyLikesModal', () => this.openMyLikes());
        if (this._npcProfileId) {
            const nid = this._npcProfileId;
            this._rerenderSubScreenInPlace('wbNpcProfileSubScreen', () => this.openNpcProfile(nid));
        }
        this._rerenderSubScreenInPlace('wbHistoryModal', () => this.openBrowseHistory());
    },

    _isLikedByMe(postId) {
        return (AppState.data.weiboData?.myLikedPostIds || []).includes(postId);
    },

    // 周边闸门：参考 forum.js 1249 / melonbooks.getEventTopicGate 的设计
    // 没有官方周边时不该出现代购 / 拼团 / 周边讨论；只有预告时不该出现到货 / 开箱 / 跑单等
    _getMerchGate() {
        const officialInfo = AppState.data.broadcast?.officialInfo || [];
        const goodsEntries = officialInfo.filter(e => e.category === 'goods');
        const releasedGoods = goodsEntries.filter(e => e.isGoodsRelease);
        return {
            hasAnyGoods: goodsEntries.length > 0,
            hasReleasedGoods: releasedGoods.length > 0,
            // 注入到 prompt 的状态描述（无周边时显式禁止讨论代购 / 拼团等）
            promptGateText: goodsEntries.length === 0
                ? '\n【官方周边状态 — 严守】当前世界观里官方尚未发布任何周边、不要在博文 / 评论里讨论代购 / 拼团 / 周边购买 / 开箱 / 排单 / 跑单 / 限购 / 团长收款等话题（这些话题只在官方有周边发布之后才合理出现）'
                : releasedGoods.length === 0
                ? '\n【官方周边状态】官方已发布周边预告但尚未正式发售、可以蹲货 / 等开团 / 讨论预告、但不要写已经收到货 / 开箱 / 到货反馈 / 跑单已发生等需要货到才存在的话题'
                : ''
        };
    },

    // 详情页「+ 加载更多评论」：调用一次 LLM、生成 5-8 条不同粉丝的中文评论挂到 post.replies
    // 跨池工作：能处理 wd.posts 里的普通博文 + _searchResults 里的搜索结果博文
    async _generateMoreCommentsForPost(postId, sortBy = 'hot') {
        if (this._genMoreCommentsLock) {
            Utils.showToast(I18n.t('weibo.detail_gen_in_progress', '正在生成评论中、请稍候'));
            return;
        }
        const wd = AppState.data.weiboData;
        if (!wd) return;

        let post = (wd.posts || []).find(p => p.id === postId);
        let isSearchResult = false;
        if (!post) {
            post = (this._searchResults || []).find(p => p.id === postId);
            isSearchResult = !!post;
        }
        if (!post) return;
        post.replies = post.replies || [];

        this._genMoreCommentsLock = postId;
        const btn = document.getElementById('wbDetailMoreCommentsBtn');
        if (btn) { btn.disabled = true; btn.textContent = I18n.t('weibo.detail_loading_more', '生成中…'); }

        try {
            const existingNames = new Set();
            post.replies.forEach(r => { if (r.author) existingNames.add(r.author); });
            (wd.notifications?.comments || []).filter(c => c.postId === postId).forEach(c => {
                const fan = (wd.fanFriends || []).find(f => f.id === c.fromNpcId);
                if (fan?.name) existingNames.add(fan.name);
            });

            const authorObj = this._getPostAuthor(post);
            const authorName = authorObj?.name || '匿名';
            // 用户本人的博：AI 不替博主回复评论
            const isUserPost = this._isUserPost(post);

            // 从 fanFriends 池里挑没评论过的、shuffle 后取前 8 个（博主本人不进评论者池）
            // 池子用完也照样生成：评论者可以是池外路人
            const candidates = (wd.fanFriends || [])
                .filter(f => !existingNames.has(f.name) && f.id !== post.npcId && f.name !== authorName)
                .sort(() => Math.random() - 0.5)
                .slice(0, 8);

            const worldContext = this._getWorldContext();
            const merchGate = this._getMerchGate();
            const npcList = candidates.length
                ? candidates.map(f => `・${f.name}（@${f.handle || 'user'}、${f.type || 'daily_fan'}）`).join('\n')
                : '（池里的人都评论过了、这次的评论者都是路人）';
            const dedupList = existingNames.size > 0
                ? `\n【已经评论过的人 — 不要再以同名身份发新的顶层评论（博主回复和楼中楼回复除外）】\n${[...existingNames].map(n => '・' + n).join('\n')}\n`
                : '';
            // 已有评论（带摘要）给 LLM 看：用于 REPLY_TO 楼中楼
            const existingCommentLines = post.replies.filter(r => r.author && r.content)
                .slice(-15)
                .map(r => `・${r.author}：${String(r.content).replace(/\n/g, ' ').slice(0, 30)}`);
            const replyToPool = existingCommentLines.length > 0
                ? `\n【已有评论】（REPLY_TO 可以指向这里的 NAME）\n${existingCommentLines.join('\n')}\n`
                : '';
            // 博文本身的上下文：转发原博、配图、博主简介
            const postCtxLines = [];
            if (authorObj?.bio) postCtxLines.push(`【博主简介】${authorObj.bio}`);
            if (post.repostQuote) postCtxLines.push(`【被转发的原博】${post.repostQuote.author}：${String(post.repostQuote.content || '').slice(0, 200)}`);
            if ((post.repostChain || []).length) postCtxLines.push(`【转发链】${post.repostChain.map(c => `//@${c.author}: ${c.content}`).join(' ')}`);
            const imgBrief = (typeof CnImage !== 'undefined') ? CnImage.briefOf(post) : '';
            if (imgBrief) postCtxLines.push(`【配图】图上画的是：${imgBrief}（可以说到画面，但不编这里没写的细节；不是每条评论都要提图）`);
            else if ((post.images || []).length) postCtxLines.push('【配图】这条博带了图、评论者看得到图、但你不知道图的具体内容，不要描述画面细节');
            const postCtx = postCtxLines.length ? postCtxLines.join('\n') + '\n' : '';
            const opSection = isUserPost
                ? `【博主回复】这条是用户本人发的博、不要写博主的回复（不要输出 IS_OP: true）。`
                : `【博主回复（偶尔出现）】
- 偶尔（0-2 条、不每次必出）让博主「${authorName}」回复某条已有评论或本批次更早的评论
- 标记方式：IS_OP: true + REPLY_TO: [被回复的评论的 NAME]
- 博主回复按博主自己的人设写、自然口语
- 只能回复已有评论或本批次更早出现的评论、不能回复后面还没出现的`;

            const prompt = `你在模拟中国微博平台同人圈用户的评论行为。给定一条微博、生成 5-8 条不同粉丝/路人的中文评论。

【世界设定】
${worldContext || '（未设定）'}
${this._snsRulesBlock()}
【博主】${authorName}
${postCtx}【博文】
${post.content || ''}

【可选评论者池】（可以从这里挑、也可以是池外路人；路人昵称自拟、不要和池里的人或已评论的人重名；每条顶层评论用不同的人）
${npcList}
${dedupList}${replyToPool}
${opSection}

【观众之间】评论者之间可以互相回复（REPLY_TO 填被回复的评论 NAME）、附和、接梗或抬杠。

【生态底色】
- 中国微博、不是日本推特：半公开广场感、更吵、更碎、更快、情绪更外露
- 不要营销号 / AI 总结 / 宣传文案 / 新闻播报口吻、是真实用户随手评论
- 不要每条都认真回应博文、不要每条都夸博主、不要每条都喊老师；可以跑题、可以叠楼
- 长短拉开：有一两个字的、也有说一段的、按各自的人和内容来；用语和标点也跟着人走
- LIKES 看评论本身招不招人：大多数评论赞很少、说到点子上或好笑的才多

【底线】
- 简体中文输出、严禁繁体 / 日语 / 英语整句（OOC 等少数 ACG 缩写可保留）
- 不要标题党、不要 [话题] [速报] 这种标签
- 不要捏造世界观外的剧情
${merchGate.promptGateText}

输出格式（严格、每条一段、严禁 JSON / markdown / 多余说明）：
---COMMENT---
NAME: [评论者昵称${isUserPost ? '' : '；IS_OP=true 时填博主名「' + authorName + '」'}]
HANDLE: [@handle]
LIKES: [整数]
IS_OP: [可选、true 表示博主的回复；省略 / false 表示普通评论]
REPLY_TO: [可选、回复某条评论时填它的 NAME；顶层评论省略]
CONTENT: [评论本文]

输出 5-8 条。`;

            const raw = await this._callLLM(prompt);
            const blocks = raw.split(/---\s*COMMENT\s*---/i).map(s => s.trim()).filter(Boolean);
            const now = Date.now();
            // 第一遍：建评论对象、记录 nameToId map（这批 + 旧 replies 都算）
            const nameToCommentId = new Map();
            post.replies.forEach(r => { if (r.author) nameToCommentId.set(r.author, r.id); });

            // 字段：容忍行首空格、**加粗**、全角冒号；值为空时不跨行
            const field = (b, key) => {
                const m = b.match(new RegExp('^\\s*\\**' + key + '\\**\\s*[:：]\\**[ \\t]*(.*)$', 'm'));
                return m ? m[1].replace(/\*+$/, '').trim() : '';
            };
            const usedTopNames = new Set(existingNames);
            const parsed = blocks.map((b, i) => {
                const name = field(b, 'NAME').replace(/\*/g, '').trim();
                if (!name) return null;
                const handle = field(b, 'HANDLE').replace(/^@/, '');
                const likes = parseInt(field(b, 'LIKES').replace(/[^\d]/g, '') || '0', 10);
                const isOpRaw = field(b, 'IS_OP').toLowerCase();
                const isOp = !isUserPost && (isOpRaw === 'true' || isOpRaw === 'yes');
                const replyToName = field(b, 'REPLY_TO').replace(/^\[|\]$/g, '').trim();
                const contentMatch = b.match(/\**CONTENT\**\s*[:：]\**\s*([\s\S]+?)(?=\n\s*\**[A-Z_]+\**\s*[:：]|$)/);
                const content = contentMatch ? contentMatch[1].trim() : '';
                if (!content) return null;
                // 同一个人不连发多条顶层评论（楼中楼回复和博主回复不算）
                if (!isOp && !replyToName) {
                    if (usedTopNames.has(name)) return null;
                    usedTopNames.add(name);
                }
                const fan = (wd.fanFriends || []).find(f => f.name === name);
                const commentId = this._uuid();
                if (name) nameToCommentId.set(name, commentId);
                return {
                    id: commentId,
                    npcId: fan?.id || null,
                    author: name,
                    handle,
                    content,
                    createdAt: now + i * 1500,
                    likes: Math.max(0, Math.min(likes, 999)),
                    isOpReply: isOp,
                    _replyToName: replyToName || null
                };
            }).filter(Boolean);

            // 第二遍：reply_to name → comment id（找到的设、找不到的当顶层）
            const newComments = parsed.map(c => {
                let replyToCommentId = null;
                if (c._replyToName && nameToCommentId.has(c._replyToName)) {
                    const tgt = nameToCommentId.get(c._replyToName);
                    if (tgt !== c.id) replyToCommentId = tgt; // 防止指向自己
                }
                delete c._replyToName;
                c.replyToCommentId = replyToCommentId;
                return c;
            });

            if (newComments.length === 0) {
                Utils.showToast(I18n.t('weibo.detail_gen_failed', '评论生成失败、请稍后重试'));
                return;
            }

            post.replies.push(...newComments);
            post.stats = post.stats || { likes: 0, comments: 0, reposts: 0 };
            post.stats.comments = (post.stats.comments || 0) + newComments.length;
            if (!isSearchResult) Utils.saveData();

            Utils.showToast(I18n.t('weibo.detail_gen_ok', { n: newComments.length }));
            this._closeSubScreen('wbPostDetailSubScreen');
            this.openPostDetail(postId, sortBy);
        } catch (e) {
            console.error('[Weibo MoreComments]', e);
            Utils.showToast(I18n.t('weibo.detail_gen_failed', '评论生成失败、请稍后重试') + (e.message || ''));
        } finally {
            this._genMoreCommentsLock = null;
            const btnReset = document.getElementById('wbDetailMoreCommentsBtn');
            if (btnReset) { btnReset.disabled = false; btnReset.textContent = I18n.t('weibo.detail_more_comments', '＋ 加载更多评论'); }
        }
    },

    _toggleFollow(npcId) {
        const npc = (AppState.data.weiboData?.fanFriends || []).find(f => f.id === npcId);
        if (!npc) return;
        npc.followed = !npc.followed;
        Utils.saveData();
        if (this.currentTab === 'home') this.renderHome();
        Utils.showToast(npc.followed ? I18n.t('weibo.toast_followed', '已关注') : I18n.t('weibo.toast_unfollowed', '已取消关注'));
    },

    // ========== Tab 4: 我的（仿真真实微博 IMG_1579 一级菜单）==========

    renderProfile() {
        const screen = document.getElementById('weiboTabProfile');
        if (!screen) return;
        const wd = AppState.data.weiboData;
        if (!wd) return;
        const acc = this._getCurrentAccount();
        if (!acc) return;

        screen.innerHTML = `
            <div class="wb-settings-list">
                <div class="wb-me-header" id="wbMeHeader">
                    <div class="wb-avatar wb-avatar-large wb-me-avatar" style="background:${acc.avatarColor}">${(acc.avatarLetter || acc.name || '?')[0]}</div>
                    <div class="wb-me-meta">
                        <div class="wb-me-name">${this._escapeHtml(acc.name)}</div>
                        <div class="wb-me-sub">
                            <span class="wb-renew-badge">${I18n.t('weibo.section_renew', '续费')}</span>
                            ${I18n.t('weibo.section_fans', '{n} 粉丝').replace('{n}', 14)}
                        </div>
                    </div>
                    <span class="wb-chevron">›</span>
                </div>

                <div class="wb-settings-group"></div>

                <div class="wb-settings-row wb-me-row" data-me="member">
                    <span class="wb-me-icon">${this._iconCrown()}</span>
                    <span class="wb-settings-label">${I18n.t('weibo.section_member_center', '会员中心')}</span>
                    <div class="wb-settings-trail">
                        <span class="wb-dot-red"></span>
                        <span class="wb-settings-trail-text">${I18n.t('weibo.section_member_discount', '天天享折扣')}</span>
                    </div>
                </div>
                <div class="wb-settings-row wb-me-row" data-me="settings">
                    <span class="wb-me-icon">${this._iconGear()}</span>
                    <span class="wb-settings-label">${I18n.t('weibo.section_setting', '设置')}</span>
                    <span class="wb-chevron">›</span>
                </div>
                <div class="wb-settings-row wb-me-row" data-me="decorative">
                    <span class="wb-me-icon">${this._iconCrown()}</span>
                    <span class="wb-settings-label">${I18n.t('weibo.section_member_premium', '会员专属设置')}</span>
                </div>
                <div class="wb-settings-row wb-me-row" data-me="dark_mode">
                    <span class="wb-me-icon">${this._iconMoon()}</span>
                    <span class="wb-settings-label">${I18n.t('weibo.section_dark_mode', '深色模式')}</span>
                    <span class="wb-toggle ${wd?.darkMode ? 'on' : ''}"><span class="wb-toggle-knob"></span></span>
                </div>
                <div class="wb-settings-row wb-me-row" data-me="decorative">
                    <span class="wb-me-icon">${this._iconStar()}</span>
                    <span class="wb-settings-label">${I18n.t('weibo.section_my_favorites', '我的收藏')}</span>
                </div>
                <div class="wb-settings-row wb-me-row" data-me="likes">
                    <span class="wb-me-icon">${this._iconThumb()}</span>
                    <span class="wb-settings-label">${I18n.t('weibo.section_my_likes', '我的赞')}</span>
                    <span class="wb-chevron">›</span>
                </div>
                <div class="wb-settings-row wb-me-row" data-me="decorative">
                    <span class="wb-me-icon">${this._iconUser()}</span>
                    <span class="wb-settings-label">${I18n.t('weibo.section_visitors', '主页访客')}</span>
                    <span class="wb-settings-trail-text">${I18n.t('weibo.section_visitors_count', '近期来访 {n}').replace('{n}', 0)}</span>
                </div>
                <div class="wb-settings-row wb-me-row" data-me="history">
                    <span class="wb-me-icon">${this._iconClock()}</span>
                    <span class="wb-settings-label">${I18n.t('weibo.section_history', '浏览记录')}</span>
                    <span class="wb-chevron">›</span>
                </div>

                <div class="wb-settings-group"></div>

                <div class="wb-settings-row wb-me-row" data-me="decorative">
                    <span class="wb-me-icon">${this._iconHeadphones()}</span>
                    <span class="wb-settings-label">${I18n.t('weibo.section_support', '客服中心')}</span>
                </div>
                <div class="wb-settings-row wb-me-row" data-me="drafts">
                    <span class="wb-me-icon">${this._iconDoc()}</span>
                    <span class="wb-settings-label">${I18n.t('weibo.section_drafts', '草稿箱')}</span>
                </div>
            </div>
        `;

        // 头像 / 名 row → 个人主页
        document.getElementById('wbMeHeader').onclick = () => { this._personalSearchKw = null; this.openPersonalPage(); };

        // 一级菜单各 row 分发
        screen.querySelectorAll('.wb-me-row').forEach(row => {
            row.onclick = () => {
                const target = row.dataset.me;
                if (target === 'settings') this.openSettingsSubPage();
                else if (target === 'likes') this.openMyLikes();
                else if (target === 'drafts') this.openDrafts();
                else if (target === 'dark_mode') this.toggleDarkMode();
                else if (target === 'history') this.openBrowseHistory();
                else Utils.showToast(I18n.t('weibo.toast_decorative', '仿真按钮'));
            };
        });
    },

    // 深色模式 toggle —— 持久化到 weiboData.darkMode、应用到 #weibo 容器
    toggleDarkMode() {
        const wd = AppState.data.weiboData;
        if (!wd) return;
        wd.darkMode = !wd.darkMode;
        Utils.saveData();
        this.applyDarkMode();
        this.renderProfile();
        Utils.showToast(wd.darkMode
            ? I18n.t('weibo.toast_dark_on', '已开启深色模式')
            : I18n.t('weibo.toast_dark_off', '已关闭深色模式'));
    },

    applyDarkMode() {
        const wd = AppState.data.weiboData;
        const weibo = document.getElementById('weibo');
        if (!weibo) return;
        if (wd?.darkMode) weibo.classList.add('wb-dark');
        else weibo.classList.remove('wb-dark');
    },

    // 当前账号查询：支持 personal / fanFriend / broadcast.officialNpcs 三类
    // 返回值统一格式：{id, name, handle, bio, avatarLetter, avatarColor, isVerified, officialRole?, kind}
    _getCurrentAccount() {
        const wd = AppState.data.weiboData;
        if (!wd) return null;
        const accId = wd.currentAccountId;
        if (!accId) return wd.accounts?.[0] ? { ...wd.accounts[0], kind: 'personal' } : null;

        const personal = (wd.accounts || []).find(a => a.id === accId);
        if (personal) return { ...personal, kind: 'personal' };

        const fan = (wd.fanFriends || []).find(f => f.id === accId);
        if (fan) return { ...fan, kind: 'fan' };

        // 放送局制作 NPC（声優 / 制作公司 / 工作室）—— 跨模块共享
        const offNpc = (AppState.data.broadcast?.officialNpcs || []).find(n => n.id === accId);
        if (offNpc) {
            return {
                id: offNpc.id,
                name: offNpc.name || offNpc.role || '官方',
                handle: offNpc.handle || ('official_' + (offNpc.id || '').slice(0, 6)),
                bio: (offNpc.role || '官方') + (offNpc.voicedCharacters?.length ? ' · CV: ' + offNpc.voicedCharacters.join('、') : ''),
                avatarLetter: ((offNpc.name || offNpc.role || 'O') + '')[0],
                avatarColor: '#ff8200',
                isVerified: true,
                verified: true,
                officialRole: offNpc.role,
                kind: 'official_broadcast',
            };
        }

        // fallback
        return wd.accounts?.[0] ? { ...wd.accounts[0], kind: 'personal' } : null;
    },

    // SVG icon helpers（IMG_1579 风格、灰色描边）
    _iconCrown() { return '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8l4 6 5-9 5 9 4-6v11H3z"/></svg>'; },
    _iconGear() { return '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>'; },
    _iconMoon() { return '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>'; },
    _iconStar() { return '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>'; },
    _iconThumb() { return '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.28a2 2 0 0 0 2-1.7l1.38-9a2 2 0 0 0-2-2.3zM7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3"/></svg>'; },
    _iconUser() { return '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>'; },
    _iconClock() { return '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>'; },
    _iconHeadphones() { return '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3 18v-6a9 9 0 0 1 18 0v6"/><path d="M21 19a2 2 0 0 1-2 2h-1v-6h3zM3 19a2 2 0 0 0 2 2h1v-6H3z"/></svg>'; },
    _iconDoc() { return '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>'; },

    // ========== 设置二级子页面（点「设置」row 后 modal、IMG_1583 风格）==========

    openSettingsSubPage() {
        const wd = AppState.data.weiboData;
        const acc = this._getCurrentAccount();
        if (!acc) return;
        const draftCount = (wd.drafts || []).length;

        const html = `
                <div class="wb-modal-bar">
                    <button class="wb-modal-close" id="wbSettingsSubBack">‹</button>
                    <div class="wb-modal-title">${I18n.t('weibo.settings_sub_title', '设置')}</div>
                    <span style="width:28px;"></span>
                </div>
                <div class="wb-modal-body wb-settings-sub-body">
                    <div class="wb-settings-row" id="wbSubAccount">
                        <span class="wb-settings-label">${I18n.t('weibo.settings_account', '账号')}</span>
                        <div class="wb-settings-trail">
                            <div class="wb-avatar wb-avatar-tiny" style="background:${acc.avatarColor}">${(acc.avatarLetter || acc.name || '?')[0]}</div>
                            <span class="wb-settings-trail-text">${this._escapeHtml(acc.name)}</span>
                            <span class="wb-chevron">›</span>
                        </div>
                    </div>
                    <div class="wb-settings-row" data-sub="account-security">
                        <span class="wb-settings-label">${I18n.t('weibo.settings_account_security', '账号与安全')}</span>
                        <span class="wb-chevron">›</span>
                    </div>
                    <div class="wb-settings-row" data-sub="api">
                        <span class="wb-settings-label">${I18n.t('weibo.settings_api_cn', '中文圈 API 设置')}</span>
                        <span class="wb-chevron">›</span>
                    </div>

                    <div class="wb-settings-group"></div>

                    <div class="wb-settings-row" data-sub="decorative">
                        <span class="wb-settings-label">${I18n.t('weibo.settings_msg', '消息设置')}</span>
                        <span class="wb-chevron">›</span>
                    </div>
                    <div class="wb-settings-row" data-sub="decorative">
                        <span class="wb-settings-label">${I18n.t('weibo.settings_push', '推送设置')}</span>
                        <span class="wb-chevron">›</span>
                    </div>
                    <div class="wb-settings-row" data-sub="decorative">
                        <span class="wb-settings-label">${I18n.t('weibo.settings_privacy', '隐私')}</span>
                        <span class="wb-chevron">›</span>
                    </div>
                    <div class="wb-settings-row" data-sub="decorative">
                        <span class="wb-settings-label">${I18n.t('weibo.settings_general', '通用')}</span>
                        <span class="wb-chevron">›</span>
                    </div>

                    <div class="wb-settings-group"></div>

                    <div class="wb-settings-row" data-sub="drafts">
                        <span class="wb-settings-label">${I18n.t('weibo.btn_drafts', '草稿箱')}</span>
                        <div class="wb-settings-trail">
                            ${draftCount > 0 ? `<span class="wb-settings-trail-text">${draftCount}</span>` : ''}
                            <span class="wb-chevron">›</span>
                        </div>
                    </div>
                    <div class="wb-settings-row" data-sub="reset-pool">
                        <span class="wb-settings-label">${I18n.t('weibo.settings_reset_npc', '重置中文圈 NPC 池')}</span>
                        <span class="wb-chevron">›</span>
                    </div>
                    <div class="wb-settings-row" data-sub="decorative">
                        <span class="wb-settings-label">${I18n.t('weibo.settings_recommend', '推荐给好友')}</span>
                    </div>
                    <div class="wb-settings-row" data-sub="decorative">
                        <span class="wb-settings-label">${I18n.t('weibo.settings_rating', '评分鼓励')}</span>
                        <span class="wb-chevron">›</span>
                    </div>
                    <div class="wb-settings-row" data-sub="decorative">
                        <span class="wb-settings-label">${I18n.t('weibo.settings_about', '关于我们')}</span>
                        <div class="wb-settings-trail">
                            <span class="wb-settings-trail-text">v${typeof Changelog !== 'undefined' && Changelog.CURRENT ? Changelog.CURRENT : '2.73'}</span>
                            <span class="wb-chevron">›</span>
                        </div>
                    </div>

                    <div class="wb-settings-group"></div>

                    <div class="wb-settings-logout">${I18n.t('weibo.settings_logout', '登出当前账号')}</div>
                </div>
        `;
        this._openSubScreen('wbSettingsSubModal', html);

        document.getElementById('wbSettingsSubBack').onclick = () => this._closeSubScreen('wbSettingsSubModal');
        document.getElementById('wbSubAccount').onclick = () => { this._personalSearchKw = null; this.openPersonalPage(); };
        document.querySelectorAll('#wbSettingsSubModal .wb-settings-row[data-sub]').forEach(row => {
            row.onclick = () => {
                const target = row.dataset.sub;
                if (target === 'account-security') this.openAccountManagement();
                else if (target === 'drafts') this.openDrafts();
                else if (target === 'reset-pool') this._confirmResetWeiboPool();
                else if (target === 'api') this.openApiSettings();
                else Utils.showToast(I18n.t('weibo.toast_decorative', '仿真按钮'));
            };
        });
        const logout = document.querySelector('#wbSettingsSubModal .wb-settings-logout');
        // 登出 → 账号切换页（与「账号与安全」同一处）
        if (logout) logout.onclick = () => this.openAccountSwitcher();
    },

    // ========== 我的赞（仿真 IMG_1586 风格）==========

    openMyLikes() {
        const wd = AppState.data.weiboData;
        const likedIds = wd.myLikedPostIds || [];
        const sub = this._myLikesSubTab || 'post';
        const likedPosts = likedIds
            .map(id => (wd.posts || []).find(p => p.id === id))
            .filter(Boolean)
            .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
        // 点过赞的评论：最近点的在前；评论或原博已不在的跳过
        const likedComments = (wd.myLikedCommentIds || []).slice().reverse().map(cid => {
            for (const p of (wd.posts || [])) {
                const c = this._findComment(p, cid);
                if (c) return { comment: c, post: p };
            }
            return null;
        }).filter(Boolean);

        const html = `
                <div class="wb-modal-bar">
                    <button class="wb-modal-close" id="wbMyLikesBack">‹</button>
                    <div class="wb-modal-title">${I18n.t('weibo.my_likes_title', '我的赞')}</div>
                    <span style="width:28px;"></span>
                </div>
                <div class="wb-likes-subtabs">
                    <button class="wb-subtab ${sub === 'post' ? 'active' : ''}" data-sub="post">${I18n.t('weibo.my_likes_tab_post', '微博')}</button>
                    <button class="wb-subtab ${sub === 'comment' ? 'active' : ''}" data-sub="comment">${I18n.t('weibo.my_likes_tab_comment', '评论')}</button>
                </div>
                <div class="wb-modal-body wb-modal-body-gray" style="padding:0;">
                    ${sub === 'post'
                        ? (likedPosts.length > 0
                            ? `<div class="wb-feed">${likedPosts.map(p => this._renderPostCard(p)).join('')}</div>`
                            : `<div class="wb-empty">${I18n.t('weibo.my_likes_empty_post', '还没有点赞过微博')}</div>`)
                        : (likedComments.length > 0
                            ? likedComments.map(x => this._renderLikedCommentItem(x)).join('')
                            : `<div class="wb-empty">${I18n.t('weibo.my_likes_empty_comment', '还没有点赞过评论')}</div>`)
                    }
                </div>
        `;
        this._openSubScreen('wbMyLikesModal', html);

        document.getElementById('wbMyLikesBack').onclick = () => this._closeSubScreen('wbMyLikesModal');
        document.querySelectorAll('#wbMyLikesModal .wb-subtab').forEach(btn => {
            btn.onclick = () => {
                this._myLikesSubTab = btn.dataset.sub;
                this._closeSubScreen('wbMyLikesModal');
                this.openMyLikes();
            };
        });
        const likesNode = document.getElementById('wbMyLikesModal');
        this._bindCardActions(likesNode);
        if (likesNode) likesNode.querySelectorAll('.wb-liked-comment-item').forEach(el => {
            el.onclick = () => this.openPostDetail(el.dataset.postId);
        });
    },

    // 我的赞 → 评论：一行一条评论、下面带原博摘要，点开原博
    _renderLikedCommentItem({ comment, post }) {
        const fan = this._rosterNpc(comment.fromNpcId || comment.npcId);
        const acc = !fan && comment.accountId ? this._getPostAuthor({ accountId: comment.accountId }) : null;
        const name = fan?.name || acc?.name || comment.author || I18n.t('weibo.comment_unknown_user', '已注销用户');
        const color = fan?.avatarColor || acc?.avatarColor || this._colorFromString(name);
        return `
            <div class="wb-notif-item wb-liked-comment-item" data-post-id="${this._escapeHtml(post.id)}">
                <div class="wb-avatar" style="background:${color}">${this._escapeHtml((name || '?')[0])}</div>
                <div class="wb-notif-body">
                    <div class="wb-notif-head">
                        <span class="wb-notif-name">${this._escapeHtml(name)}</span>
                        <span class="wb-notif-time">${this._formatTime(comment.createdAt)}</span>
                    </div>
                    <div class="wb-notif-text">${this._escapeHtml(comment.content || '')}</div>
                    <div class="wb-notif-quote">${this._escapeHtml((post.content || '').slice(0, 60))}</div>
                </div>
            </div>
        `;
    },

    openApiSettings() {
        Navigation.goTo('settings-api');
        setTimeout(() => {
            if (typeof WeiboApiSettings !== 'undefined') WeiboApiSettings.init();
            const card = document.getElementById('weiboApiCard');
            if (card) card.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }, 200);
    },

    _confirmResetWeiboPool() {
        if (typeof DataExport !== 'undefined' && DataExport.resetWeiboNpcPool) {
            DataExport.resetWeiboNpcPool();
            this.renderProfile();
            this.renderHome();
        }
    },

    // ========== 个人主页（仿真真实微博、IMG_1582 风格）==========

    openPersonalPage() {
        const wd = AppState.data.weiboData;
        const acc = this._getCurrentAccount();
        if (!acc) return;
        const myPosts = (wd.posts || []).filter(p => p.accountId === acc.id && !p.isDraft);
        const isOfficial = !!acc.officialRole;
        // 关注数 = 已关注的 NPC 数（followed 记在 NPC 对象上、不分账号；当前账号自己是 NPC 时不算自己）
        const followingCount = this._getFollowedNpcIds().filter(id => id !== acc.id).length;
        // 主页内搜索：有关键词时列表只显示匹配的微博（关键词存在 this._personalSearchKw、点赞等重开主页时保留）
        const searchKw = this._personalSearchKw || '';
        const shownPosts = searchKw
            ? myPosts.filter(p => (p.content || '').toLowerCase().includes(searchKw.toLowerCase()))
            : myPosts;
        const searchBar = searchKw
            ? `<div class="wb-personal-posts-header wb-personal-search-bar" id="wbPersonalSearchBar">${I18n.t('weibo.profile_search_bar', '搜索「{q}」· {n} 条　点此清除').replace('{n}', shownPosts.length).replace('{q}', this._escapeHtml(searchKw))}</div>`
            : '';
        const emptyText = searchKw
            ? I18n.t('weibo.profile_search_empty', '没有匹配的微博')
            : I18n.t('weibo.profile_empty', '还没有发过微博');

        const html = `
                <div class="wb-personal-banner">
                    <button class="wb-personal-back" id="wbPersonalBack" aria-label="back">
                        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5L8 12l7 7"/></svg>
                    </button>
                    <div class="wb-personal-banner-actions">
                        <button class="wb-personal-icon-btn" id="wbPersonalSearch" aria-label="search">
                            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.35-4.35"/></svg>
                        </button>
                        <button class="wb-personal-icon-btn" id="wbPersonalCompose" aria-label="post">
                            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>
                        </button>
                    </div>
                </div>
                <div class="wb-personal-info">
                    <div class="wb-avatar wb-avatar-large wb-personal-avatar" style="background:${acc.avatarColor}">${(acc.avatarLetter || acc.name || '?')[0]}</div>
                    <div class="wb-personal-action-row">
                        <button class="wb-circle-btn" id="wbPersonalCalendar" aria-label="calendar">
                            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
                        </button>
                        <button class="wb-circle-btn" id="wbPersonalQrcode" aria-label="qr">
                            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><line x1="14" y1="14" x2="14" y2="21"/><line x1="14" y1="17" x2="17" y2="17"/><line x1="17" y1="21" x2="21" y2="21"/></svg>
                        </button>
                        <button class="wb-circle-btn" id="wbPersonalEditProfile" aria-label="edit profile">
                            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/><path d="M18 13l4-4"/></svg>
                        </button>
                    </div>
                </div>
                <div class="wb-personal-body">
                    <div class="wb-personal-name">${this._escapeHtml(acc.name)} ${(acc.isVerified || acc.verified) ? '<span class="wb-v-badge">V</span>' : ''}${isOfficial ? ` <span class="wb-official-tag">${this._escapeHtml(acc.officialRole)}</span>` : ''}</div>
                    <div class="wb-personal-bio">${I18n.t('weibo.personal_bio_prefix', '简介：')}${this._escapeHtml(acc.bio || I18n.t('weibo.personal_bio_empty', '这个人很懒、什么都没写'))}</div>
                    <div class="wb-personal-stats">
                        <div class="wb-personal-stat"><b>${followingCount}</b> <span>${I18n.t('weibo.profile_following', '关注')}</span></div>
                        <div class="wb-personal-stat"><b>14</b> <span>${I18n.t('weibo.profile_followers', '粉丝')}</span></div>
                        <div class="wb-personal-stat"><b>${myPosts.reduce((n, p) => n + (p.stats?.likes || 0), 0)}</b> <span>${I18n.t('weibo.profile_likes', '赞')}</span></div>
                    </div>
                </div>
                <div class="wb-personal-posts-header">
                    <span>${I18n.t('weibo.profile_my_posts', '微博')} ${myPosts.length}</span>
                </div>
                ${searchBar}
                <div class="wb-personal-feed">
                    ${shownPosts.map(p => this._renderPostCard(p)).join('') || `<div class="wb-empty">${emptyText}</div>`}
                </div>
        `;
        this._openSubScreen('wbPersonalModal', html);
        const wrapper = document.getElementById('wbPersonalModal');
        if (wrapper) wrapper.classList.add('wb-personal-modal');

        document.getElementById('wbPersonalBack').onclick = () => {
            this._personalSearchKw = null;
            this._closeSubScreen('wbPersonalModal');
        };
        const searchBarEl = document.getElementById('wbPersonalSearchBar');
        if (searchBarEl) searchBarEl.onclick = () => {
            this._personalSearchKw = null;
            this._closeSubScreen('wbPersonalModal');
            this.openPersonalPage();
        };
        document.getElementById('wbPersonalCompose').onclick = () => this.openComposer();
        document.getElementById('wbPersonalSearch').onclick = () => this._searchMyPosts();
        document.getElementById('wbPersonalEditProfile').onclick = () => this.openEditProfile();
        document.getElementById('wbPersonalCalendar').onclick = () => Utils.showToast(I18n.t('weibo.toast_decorative', '仿真按钮'));
        document.getElementById('wbPersonalQrcode').onclick = () => Utils.showToast(I18n.t('weibo.toast_decorative', '仿真按钮'));

        this._bindCardActions(document.getElementById('wbPersonalModal'));
    },

    _searchMyPosts() {
        const kw = (prompt(I18n.t('weibo.search_my_prompt', '搜索我的微博：')) || '').trim();
        if (!kw) return;
        const wd = AppState.data.weiboData;
        const accId = wd.currentAccountId;
        const results = (wd.posts || []).filter(p =>
            p.accountId === accId && !p.isDraft &&
            (p.content || '').toLowerCase().includes(kw.toLowerCase())
        );
        if (results.length === 0) {
            Utils.showToast(I18n.t('weibo.search_result_count', '找到 {n} 条').replace('{n}', results.length));
            return;
        }
        // 有匹配：主页列表只显示匹配结果、列表上方给一行可清除的提示条
        this._personalSearchKw = kw;
        this._closeSubScreen('wbPersonalModal');
        this.openPersonalPage();
    },

    // ========== NPC 主页（点名册里 NPC 的头像／名字进来；只展示已有数据、不调模型）==========

    openNpcProfile(npcId) {
        const wd = AppState.data.weiboData;
        const npc = this._rosterNpc(npcId);
        if (!wd || !npc) return;
        this._npcProfileId = npc.id;
        // 关注数没有现成数据：第一次打开时定一个数存下来、之后固定
        if (typeof npc.followingCount !== 'number') {
            npc.followingCount = 20 + this._stableSmallInt(npc.id, 480);
            Utils.saveData();
        }
        const posts = (wd.posts || [])
            .filter(p => p.npcId === npc.id && !p.isDraft && !p._fromSearch)
            .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
        const followed = !!npc.followed;
        const fmt = n => (n >= 10000 ? (Math.round(n / 1000) / 10) + I18n.t('weibo.num_wan', '万') : String(n));

        const html = `
                <div class="wb-personal-banner wb-npc-banner">
                    <button class="wb-personal-back" id="wbNpcProfileBack" aria-label="back">
                        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5L8 12l7 7"/></svg>
                    </button>
                </div>
                <div class="wb-personal-info">
                    <div class="wb-avatar wb-avatar-large wb-personal-avatar" style="background:${npc.avatarColor || '#888'}">${this._escapeHtml((npc.name || '?')[0])}</div>
                    <div class="wb-personal-action-row">
                        <button class="wb-npc-follow-btn${followed ? ' followed' : ''}" id="wbNpcProfileFollow">${followed ? I18n.t('weibo.topic_already_followed', '已关注') : '+ ' + I18n.t('weibo.btn_follow', '关注')}</button>
                    </div>
                </div>
                <div class="wb-personal-body">
                    <div class="wb-personal-name">${this._escapeHtml(npc.name)} ${npc.verified ? '<span class="wb-v-badge">V</span>' : ''}</div>
                    <div class="wb-personal-bio">${I18n.t('weibo.personal_bio_prefix', '简介：')}${this._escapeHtml(npc.bio || I18n.t('weibo.personal_bio_empty', '这个人很懒、什么都没写'))}</div>
                    <div class="wb-personal-stats">
                        <div class="wb-personal-stat"><b>${fmt(npc.followingCount)}</b> <span>${I18n.t('weibo.profile_following', '关注')}</span></div>
                        <div class="wb-personal-stat"><b>${fmt(npc.followerCount || 0)}</b> <span>${I18n.t('weibo.profile_followers', '粉丝')}</span></div>
                    </div>
                </div>
                <div class="wb-personal-posts-header">
                    <span>${I18n.t('weibo.profile_my_posts', '微博')} ${posts.length}</span>
                </div>
                <div class="wb-personal-feed">
                    ${posts.map(p => this._renderPostCard(p)).join('') || `<div class="wb-empty">${I18n.t('weibo.npc_profile_empty', 'TA 还没有发过微博')}</div>`}
                </div>
        `;
        const node = this._openSubScreen('wbNpcProfileSubScreen', html);
        if (!node) return;
        node.classList.add('wb-personal-modal');
        document.getElementById('wbNpcProfileBack').onclick = () => {
            this._npcProfileId = null;
            this._closeSubScreen('wbNpcProfileSubScreen');
        };
        document.getElementById('wbNpcProfileFollow').onclick = () => {
            this._toggleFollow(npc.id);
            this._rerenderSubScreenInPlace('wbNpcProfileSubScreen', () => this.openNpcProfile(npc.id));
        };
        this._bindCardActions(node);
        // 在 TA 自己的主页里再点 TA 的头像不用再开一层
        node.querySelectorAll(`.wb-npc-link`).forEach(el => {
            if (el.dataset.npcLink === npc.id) {
                el.onclick = (e) => e.stopPropagation();
            }
        });
    },

    // ========== 浏览记录（「我的」→ 浏览记录：最近看过的微博详情、去重、最新在前）==========

    _BROWSE_HISTORY_MAX: 100,

    _recordBrowse(postId) {
        const wd = AppState.data.weiboData;
        if (!wd || !postId) return;
        const list = Array.isArray(wd.browseHistory) ? wd.browseHistory.filter(h => h && h.postId !== postId) : [];
        list.unshift({ postId, viewedAt: Date.now() });
        wd.browseHistory = list.slice(0, this._BROWSE_HISTORY_MAX);
        Utils.saveData();
    },

    // 还在存档里的浏览记录（原微博删了的不列）
    _browseHistoryPosts() {
        const wd = AppState.data.weiboData;
        const posts = wd?.posts || [];
        return (Array.isArray(wd?.browseHistory) ? wd.browseHistory : [])
            .map(h => h && posts.find(p => p.id === h.postId))
            .filter(Boolean);
    },

    openBrowseHistory() {
        const cards = this._browseHistoryPosts().map(p => this._renderPostCard(p)).filter(Boolean);
        const html = `
                <div class="wb-modal-bar">
                    <button class="wb-modal-close" id="wbHistoryBack">‹</button>
                    <div class="wb-modal-title">${I18n.t('weibo.history_title', '浏览记录')}</div>
                    <span style="width:28px;"></span>
                </div>
                <div class="wb-modal-body wb-history-body">
                    ${cards.length > 0
                        ? `<div class="wb-feed">${cards.join('')}</div>`
                        : `<div class="wb-empty">${I18n.t('weibo.history_empty', '还没有浏览记录')}</div>`}
                </div>
        `;
        const node = this._openSubScreen('wbHistoryModal', html);
        if (!node) return;
        document.getElementById('wbHistoryBack').onclick = () => this._closeSubScreen('wbHistoryModal');
        this._bindCardActions(node);
    },

    // ========== 编辑个人资料（仿真表单页、IMG_1588 风格）==========

    openEditProfile() {
        const wd = AppState.data.weiboData;
        const accId = wd.currentAccountId;
        const acc = (wd.accounts || []).find(a => a.id === accId);
        if (!acc) {
            Utils.showToast(I18n.t('weibo.edit_official_not_allowed', '官方账号信息不可编辑'));
            return;
        }

        const html = `
                <div class="wb-modal-bar">
                    <button class="wb-modal-close" id="wbEditProfileBack">‹</button>
                    <div class="wb-modal-title">${I18n.t('weibo.edit_profile_title', '编辑个人资料')}</div>
                    <span style="width:28px;"></span>
                </div>
                <div class="wb-modal-body wb-edit-profile-body">
                    <div class="wb-edit-avatar-section">
                        <div class="wb-avatar wb-avatar-xl" style="background:${acc.avatarColor}">${(acc.avatarLetter || acc.name || '?')[0]}</div>
                    </div>
                    <div class="wb-edit-row" data-field="name">
                        <span class="wb-edit-label">${I18n.t('weibo.edit_field_name', '昵称')}</span>
                        <span class="wb-edit-value">${this._escapeHtml(acc.name)}</span>
                        <span class="wb-chevron">›</span>
                    </div>
                    <div class="wb-edit-row" data-field="bio">
                        <span class="wb-edit-label">${I18n.t('weibo.edit_field_bio', '简介')}</span>
                        <span class="wb-edit-value">${this._escapeHtml(acc.bio || I18n.t('weibo.personal_bio_empty', '这个人很懒、什么都没写'))}</span>
                        <span class="wb-chevron">›</span>
                    </div>
                    <div class="wb-settings-group"></div>
                    <div class="wb-edit-row" data-field="gender">
                        <span class="wb-edit-label">${I18n.t('weibo.edit_field_gender', '性别')}</span>
                        <span class="wb-edit-value">${this._escapeHtml(acc.gender || I18n.t('weibo.edit_unset', '未设置'))}</span>
                        <span class="wb-chevron">›</span>
                    </div>
                    <div class="wb-edit-row" data-field="birthday">
                        <span class="wb-edit-label">${I18n.t('weibo.edit_field_birthday', '生日')}</span>
                        <span class="wb-edit-value">${this._escapeHtml(acc.birthday || I18n.t('weibo.edit_unset', '未设置'))}</span>
                        <span class="wb-chevron">›</span>
                    </div>
                    <div class="wb-edit-row" data-field="hometown">
                        <span class="wb-edit-label">${I18n.t('weibo.edit_field_hometown', '家乡')}</span>
                        <span class="wb-edit-value">${this._escapeHtml(acc.hometown || I18n.t('weibo.edit_other', '其他'))}</span>
                        <span class="wb-chevron">›</span>
                    </div>
                    <div class="wb-edit-row" data-field="relation">
                        <span class="wb-edit-label">${I18n.t('weibo.edit_field_relation', '感情状态')}</span>
                        <span class="wb-edit-value">${this._escapeHtml(acc.relationStatus || I18n.t('weibo.edit_unset', '不选'))}</span>
                        <span class="wb-chevron">›</span>
                    </div>
                    <div class="wb-settings-group"></div>
                    <div class="wb-edit-row wb-edit-row-static">
                        <span class="wb-edit-label">${I18n.t('weibo.edit_field_register', '注册时间')}</span>
                        <span class="wb-edit-value">${new Date(acc.createdAt).toISOString().slice(0, 10)}</span>
                    </div>
                </div>
        `;
        this._openSubScreen('wbEditProfileModal', html);

        document.getElementById('wbEditProfileBack').onclick = () => this._closeSubScreen('wbEditProfileModal');

        document.querySelectorAll('#wbEditProfileModal .wb-edit-row[data-field]').forEach(row => {
            row.onclick = () => {
                const field = row.dataset.field;
                if (field === 'name') {
                    const v = prompt(I18n.t('weibo.edit_prompt_name', '请输入账号名'), acc.name);
                    if (v === null) return;
                    const t = v.trim();
                    if (t) { acc.name = t; acc.avatarLetter = t[0] || 'P'; }
                } else if (field === 'bio') {
                    const v = prompt(I18n.t('weibo.edit_prompt_bio', '请输入简介（可选）'), acc.bio || '');
                    if (v === null) return;
                    acc.bio = v;
                } else if (this._EDIT_DISPLAY_FIELDS[field]) {
                    // 性别 / 生日 / 家乡 / 感情状态：只用于显示；清空 = 回到「未设置」
                    const [key, i18nKey, fb] = this._EDIT_DISPLAY_FIELDS[field];
                    const v = prompt(I18n.t(i18nKey, fb), acc[key] || '');
                    if (v === null) return;
                    acc[key] = v.trim().slice(0, 30);
                }
                Utils.saveData();
                this._closeSubScreen('wbEditProfileModal');
                this.openEditProfile();
                // 同步刷新底层 profile / personal page
                this.renderProfile();
                if (document.getElementById('wbPersonalModal')) {
                    this._closeSubScreen('wbPersonalModal');
                    this.openPersonalPage();
                }
            };
        });

    },

    // 资料页可改的展示字段：data-field → [账号字段名, 输入框提示 key, 兜底文案]
    _EDIT_DISPLAY_FIELDS: {
        gender: ['gender', 'weibo.edit_prompt_gender', '请输入性别'],
        birthday: ['birthday', 'weibo.edit_prompt_birthday', '请输入生日'],
        hometown: ['hometown', 'weibo.edit_prompt_hometown', '请输入家乡'],
        relation: ['relationStatus', 'weibo.edit_prompt_relation', '请输入感情状态'],
    },

    // 兼容旧 alias（向后兼容、避免外部其他调用）
    openAccountManagement() {
        this.openAccountSwitcher();
    },

    // ========== Composer + 草稿箱 ==========

    // opts.repostOf：转发时被转的那条微博 id（草稿里存着的也会带回来）
    openComposer(editId = null, opts = {}) {
        const wd = AppState.data.weiboData;
        const acc = this._getCurrentAccount();
        if (!acc) return;
        const editing = editId ? (wd.drafts || []).find(d => d.id === editId) : null;
        const repostOf = (opts && opts.repostOf) || editing?.repostOf || null;
        const repostSrc = repostOf ? this._findAnyPost(repostOf) : null;
        // 被转的那条已经不在了（草稿里留着的旧引用）：当普通微博写
        const repostPreview = repostSrc
            ? `<div class="wb-comp-repost-preview">${this._renderPostBody(Object.assign({ type: 'repost', content: '' }, this._repostPreviewFields(repostSrc)))}</div>`
            : '';

        // 仿真真微博 composer 全屏页面（IMG_1593 风格）
        const initialText = editing ? this._escapeHtml(editing.content) : '';
        const html = `
                <div class="wb-comp-bar">
                    <button class="wb-comp-bar-x" id="wbCompCancel" aria-label="cancel">
                        <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                    </button>
                    <div class="wb-comp-bar-avatar-wrap">
                        <div class="wb-avatar wb-avatar-comp" style="background:${acc.avatarColor}">${(acc.avatarLetter || acc.name || '?')[0]}</div>
                    </div>
                    <button class="wb-comp-bar-send" id="wbCompSubmit" aria-label="send">
                        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>
                    </button>
                </div>
                <div class="wb-comp-area">
                    <textarea id="wbCompText" class="wb-comp-textarea" placeholder="${repostSrc ? I18n.t('weibo.compose_repost_placeholder', '说说分享心得...') : I18n.t('weibo.compose_placeholder', '写点什么...')}">${initialText}</textarea>
                    ${repostPreview}
                    <div class="wb-comp-image-grid"${repostSrc ? ' style="display:none"' : ''}>
                        <div class="wb-comp-image-plus">
                            <svg viewBox="0 0 24 24" width="32" height="32" fill="none" stroke="#bbb" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
                        </div>
                    </div>
                    <div class="wb-comp-chips">
                        <div class="wb-comp-chip">
                            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>
                            <span>${I18n.t('weibo.compose_location', '你在哪里？')}</span>
                        </div>
                        <div class="wb-comp-chip">
                            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="2"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07M8.46 8.46a5 5 0 0 0 0 7.07M4.93 4.93a10 10 0 0 0 0 14.14"/></svg>
                            <span>${I18n.t('weibo.compose_visibility_public', '公开')}</span>
                        </div>
                    </div>
                </div>
                <div class="wb-comp-toolbar-bottom">
                    <button class="wb-comp-tool" data-tool="image" aria-label="image">
                        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>
                    </button>
                    <button class="wb-comp-tool" data-tool="grid" aria-label="grid">
                        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/></svg>
                    </button>
                    <button class="wb-comp-tool" data-tool="mention" aria-label="mention">
                        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-3.92 7.94"/></svg>
                    </button>
                    <button class="wb-comp-tool" data-tool="topic" aria-label="topic">
                        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><line x1="4" y1="9" x2="20" y2="9"/><line x1="4" y1="15" x2="20" y2="15"/><line x1="10" y1="3" x2="8" y2="21"/><line x1="16" y1="3" x2="14" y2="21"/></svg>
                    </button>
                    <button class="wb-comp-tool" data-tool="emoji" aria-label="emoji">
                        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><line x1="9" y1="9" x2="9.01" y2="9"/><line x1="15" y1="9" x2="15.01" y2="9"/></svg>
                    </button>
                    <div class="wb-comp-toolbar-spacer"></div>
                    <span class="wb-comp-count" id="wbCompCount">0</span>
                    <input type="hidden" id="wbCompType" value="${repostSrc ? 'repost' : this._escapeHtml(editing?.type === 'repost' ? 'text' : (editing?.type || 'text'))}">
                    <button class="wb-comp-draft-btn" id="wbCompDraft" aria-label="save draft">${I18n.t('weibo.compose_save_draft_short', '草稿')}</button>
                </div>
        `;
        this._openSubScreen('wbComposer', html);

        const textarea = document.getElementById('wbCompText');
        const countEl = document.getElementById('wbCompCount');
        const updateCount = () => { if (countEl) countEl.textContent = (textarea?.value || '').length; };
        if (textarea) {
            textarea.oninput = updateCount;
            updateCount();
            setTimeout(() => textarea.focus(), 80);
        }

        document.getElementById('wbCompCancel').onclick = () => this._closeComposer();
        const repostId = repostSrc ? repostSrc.id : null;
        document.getElementById('wbCompSubmit').onclick = () => this._submitPost(editId, repostId);
        document.getElementById('wbCompDraft').onclick = () => this._saveDraft(editId, repostId);

        // 仿真工具按钮（图片 / 九宫格 / @ / # / 表情）— 暂占位
        document.querySelectorAll('#wbComposer .wb-comp-tool').forEach(btn => {
            btn.onclick = () => {
                const t = btn.dataset.tool;
                if (t === 'topic') {
                    // 插入「##」让用户继续写超话名
                    if (textarea) {
                        const v = textarea.value;
                        const pos = textarea.selectionStart ?? v.length;
                        textarea.value = v.slice(0, pos) + '##' + v.slice(pos);
                        textarea.focus();
                        textarea.setSelectionRange(pos + 1, pos + 1);
                        updateCount();
                    }
                } else if (t === 'mention') {
                    if (textarea) {
                        const v = textarea.value;
                        const pos = textarea.selectionStart ?? v.length;
                        textarea.value = v.slice(0, pos) + '@' + v.slice(pos);
                        textarea.focus();
                        textarea.setSelectionRange(pos + 1, pos + 1);
                        updateCount();
                    }
                } else {
                    Utils.showToast(I18n.t('weibo.toast_decorative', '仿真按钮'));
                }
            };
        });
    },

    _closeComposer() {
        this._closeSubScreen('wbComposer');
    },

    // 存档或搜索临时池里找一条微博
    _findAnyPost(postId) {
        if (!postId) return null;
        return (AppState.data.weiboData?.posts || []).find(p => p.id === postId)
            || (this._searchResults || []).find(p => p.id === postId) || null;
    },

    // 转发一条微博时新博的转发字段：被转的本身是转发 → 它进转发链、原博沿用它的原博；否则直接指向它
    // 发微博页的转发预览：原博还只在搜索结果里（没进存档）时，_renderPostBody 按 id 找不到它，
    // 这里改用原博自己的作者和正文显示（只用于预览，发布时照旧先存进存档）
    _repostPreviewFields(src) {
        const f = this._buildRepostFields(src);
        const posts = AppState.data.weiboData?.posts || [];
        if (f.repostId && !posts.some(p => p.id === f.repostId)) {
            const o = this._findAnyPost(f.repostId);
            if (o) {
                f.repostQuote = { author: this._getPostAuthor(o)?.name || '?', content: o.content || '' };
                f.repostId = null;
            }
        }
        return f;
    },

    _buildRepostFields(src) {
        if (!src) return { repostId: null, repostQuote: null, repostChain: [] };
        if (src.type === 'repost') {
            const srcAuthor = this._getPostAuthor(src);
            const chain = [{ author: srcAuthor?.name || '?', content: src.content || '' }].concat(src.repostChain || []);
            return {
                repostId: src.repostId || null,
                repostQuote: src.repostId ? null : (src.repostQuote || null),
                repostChain: chain
            };
        }
        return { repostId: src.id, repostQuote: null, repostChain: [] };
    },

    _submitPost(editId = null, repostOf = null) {
        let text = document.getElementById('wbCompText').value.trim();
        // 转发可以不写字（原平台默认「转发微博」）
        if (!text && repostOf) text = I18n.t('weibo.repost_default_text', '转发微博');
        if (!text) { Utils.showToast(I18n.t('weibo.compose_empty', '内容不能为空')); return; }
        const wd = AppState.data.weiboData;
        const accId = wd.currentAccountId;
        // 被转的那条：搜索结果先存进存档（转发要指向存档里的原博）
        const repostSrc = repostOf ? this._ensurePostStored(repostOf) : null;
        const type = repostSrc ? 'repost' : document.getElementById('wbCompType').value;
        const repostFields = repostSrc ? this._buildRepostFields(repostSrc) : { repostId: null, repostQuote: null, repostChain: [] };

        const post = {
            id: 'w_' + this._uuid(),
            accountId: accId,
            npcId: null,
            content: text,
            images: [],
            type,
            longContent: type === 'long' ? text : null,
            lofterLinkSlug: type === 'long' ? this._genShortSlug() : null,
            repostId: repostFields.repostId,
            repostQuote: repostFields.repostQuote,
            repostChain: repostFields.repostChain,
            topicIds: this._extractTopicIds(text),
            mentionedAccountIds: [],
            stats: { likes: 0, comments: 0, reposts: 0 },
            source: I18n.t('weibo.source_app', '微博 i.OS 客户端'),
            isDraft: false,
            createdAt: Date.now()
        };

        wd.posts.unshift(post);
        if (repostSrc) {
            repostSrc.stats = repostSrc.stats || { likes: 0, comments: 0, reposts: 0 };
            repostSrc.stats.reposts = (repostSrc.stats.reposts || 0) + 1;
        }

        if (editId) {
            wd.drafts = (wd.drafts || []).filter(d => d.id !== editId);
        }

        Utils.saveData();
        this._closeComposer();
        Utils.showToast(I18n.t('weibo.compose_published', '已发布'));
        this.renderProfile();
        this.renderHome();
        this._rerenderSubScreenInPlace('wbPersonalModal', () => this.openPersonalPage());

        // 转发不触发后台 NPC 互动
        if (repostSrc) return post;

        // 触发 NPC 互动反应 —— 用户手动切到官方账号发博触发粉丝高反应（70%）、普通账号正常互动
        const acc = this._getCurrentAccount();
        if (acc?.kind === 'official_broadcast') {
            this._triggerOfficialReactions(post);
        } else {
            this._triggerInteractionsForUserPost(post);
        }
        return post;
    },

    _saveDraft(editId = null, repostOf = null) {
        let text = document.getElementById('wbCompText').value.trim();
        if (!text && repostOf) text = I18n.t('weibo.repost_default_text', '转发微博');
        if (!text) { Utils.showToast(I18n.t('weibo.compose_empty', '内容不能为空')); return; }
        const type = document.getElementById('wbCompType').value;
        const wd = AppState.data.weiboData;
        // 转发草稿要能找回被转的那条：搜索结果先存进存档
        if (repostOf) this._ensurePostStored(repostOf);

        if (editId) {
            const existing = (wd.drafts || []).find(d => d.id === editId);
            if (existing) {
                existing.content = text;
                existing.type = type;
                existing.repostOf = repostOf || null;
                existing.updatedAt = Date.now();
            }
        } else {
            wd.drafts = wd.drafts || [];
            wd.drafts.push({
                id: 'wd_' + this._uuid(),
                content: text,
                type,
                repostOf: repostOf || null,
                createdAt: Date.now(),
                updatedAt: Date.now()
            });
        }

        Utils.saveData();
        this._closeComposer();
        Utils.showToast(I18n.t('weibo.draft_saved', '草稿已保存'));
        this.renderProfile();
    },

    _extractTopicIds(text) {
        const matches = text.match(/#([^#\n]+)#/g) || [];
        return matches.map(m => m.slice(1, -1));
    },

    _genShortSlug() {
        return 't.cn/' + Math.random().toString(36).slice(2, 8);
    },

    _uuid() {
        return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    },

    openDrafts() {
        const wd = AppState.data.weiboData;
        const drafts = wd.drafts || [];
        if (drafts.length === 0) {
            Utils.showToast(I18n.t('weibo.drafts_empty', '草稿箱是空的'));
            return;
        }
        // v2.178.0 修 2-3：迁移到 _openSubScreen 体系（原 body insertAdjacentHTML 挂载不在 #weibo.wb-dark 容器内、不跟深色模式）
        const html = `
                <div class="wb-modal-bar">
                    <button class="wb-modal-close" id="wbDraftsClose">×</button>
                    <div class="wb-modal-title">${I18n.t('weibo.drafts_title', '草稿箱')}</div>
                    <span></span>
                </div>
                <div class="wb-modal-body">
                    ${drafts.map(d => `
                        <div class="wb-draft-item" data-draft-id="${d.id}">
                            <div class="wb-draft-content">${this._escapeHtml((d.content || '').slice(0, 80))}</div>
                            <div class="wb-draft-meta">
                                <span>${this._formatTime(d.updatedAt || d.createdAt)}</span>
                                <button class="wb-draft-delete" data-draft-id="${d.id}">${I18n.t('weibo.drafts_delete', '删除')}</button>
                            </div>
                        </div>
                    `).join('')}
                </div>
        `;
        const node = this._openSubScreen('wbDraftsSubScreen', html);
        if (!node) return;

        document.getElementById('wbDraftsClose').onclick = () => this._closeSubScreen('wbDraftsSubScreen');
        node.querySelectorAll('.wb-draft-item').forEach(el => {
            el.onclick = (e) => {
                if (e.target.classList.contains('wb-draft-delete')) return;
                const id = el.dataset.draftId;
                this._closeSubScreen('wbDraftsSubScreen');
                this.openComposer(id);
            };
        });
        node.querySelectorAll('.wb-draft-delete').forEach(btn => {
            btn.onclick = (e) => {
                e.stopPropagation();
                const id = btn.dataset.draftId;
                AppState.data.weiboData.drafts = AppState.data.weiboData.drafts.filter(d => d.id !== id);
                Utils.saveData();
                this._closeSubScreen('wbDraftsSubScreen');
                this.openDrafts();
            };
        });
    },

    // ========== 账号切换 ==========

    openAccountSwitcher() {
        const wd = AppState.data.weiboData;
        // 官方账号合并源：① broadcast.officialNpcs（放送局共享官方人员）+ ② fanFriends.type='official'（兼容旧数据）
        const broadcastOfficials = (AppState.data.broadcast?.officialNpcs || []).map(n => ({
            id: n.id,
            name: n.name || n.role || '官方',
            handle: n.handle || ('official_' + (n.id || '').slice(0, 6)),
            role: n.role || '官方',
            voicedCharacters: n.voicedCharacters || [],
            source: 'broadcast',
        }));
        const fanFriendOfficials = (wd.fanFriends || []).filter(f => f.type === 'official').map(f => ({
            id: f.id,
            name: f.name,
            handle: f.handle,
            role: f.officialRole || '官方',
            avatarColor: f.avatarColor,
            source: 'fan',
        }));
        const officials = [...broadcastOfficials, ...fanFriendOfficials];

        const html = `
                <div class="wb-modal-bar">
                    <button class="wb-modal-close" id="wbAccClose">‹</button>
                    <div class="wb-modal-title">${I18n.t('weibo.account_title', '账号管理')}</div>
                    <span style="width:28px;"></span>
                </div>
                <div class="wb-modal-body wb-modal-body-gray" style="padding:0;">
                    <div class="wb-acc-section-title">${I18n.t('weibo.account_personal', '个人账户')}</div>
                    ${(wd.accounts || []).map(a => `
                        <div class="wb-acc-item ${a.id === wd.currentAccountId ? 'active' : ''}" data-acc-id="${a.id}">
                            <div class="wb-avatar" style="background:${a.avatarColor}">${(a.avatarLetter || a.name)[0]}</div>
                            <div class="wb-acc-name">${this._escapeHtml(a.name)}<small>@${this._escapeHtml(a.handle)}</small></div>
                            ${a.id === wd.currentAccountId ? '<span class="wb-acc-active">✓</span>' : ''}
                        </div>
                    `).join('')}
                    <button class="wb-acc-add" id="wbAccAdd">+ ${I18n.t('weibo.account_add', '添加新账号')}</button>

                    ${officials.length > 0 ? `
                        <div class="wb-acc-section-title">${I18n.t('weibo.account_official', '官方账号')}</div>
                        ${officials.map(o => `
                            <div class="wb-acc-item wb-acc-official ${o.id === wd.currentAccountId ? 'active' : ''}" data-acc-id="${o.id}">
                                <div class="wb-avatar" style="background:${o.avatarColor || '#ff8200'}">${((o.name || o.role || 'O') + '')[0]}</div>
                                <div class="wb-acc-name">${this._escapeHtml(o.name)} <span class="wb-v-badge">V</span><small>@${this._escapeHtml(o.handle)} · ${this._escapeHtml(o.role || '')}</small></div>
                                ${o.id === wd.currentAccountId ? '<span class="wb-acc-active">✓</span>' : ''}
                            </div>
                        `).join('')}
                        <div class="wb-acc-section-hint">${I18n.t('weibo.account_official_hint', '官方账号来自放送局 → 制作 NPC、所有模块共享')}</div>
                    ` : `
                        <div class="wb-acc-section-title">${I18n.t('weibo.account_official', '官方账号')}</div>
                        <div class="wb-acc-empty">${I18n.t('weibo.account_official_empty', '还没有官方账号、可在放送局 → 制作 NPC 添加')}</div>
                    `}
                </div>
        `;
        this._openSubScreen('wbAccountModal', html);

        document.getElementById('wbAccClose').onclick = () => this._closeSubScreen('wbAccountModal');

        document.querySelectorAll('#wbAccountModal .wb-acc-item').forEach(el => {
            el.onclick = () => {
                const id = el.dataset.accId;
                AppState.data.weiboData.currentAccountId = id;
                Utils.saveData();
                this._closeSubScreen('wbAccountModal');
                this.renderProfile();
                Utils.showToast(I18n.t('weibo.account_switched', '已切换账号'));
            };
        });

        document.getElementById('wbAccAdd').onclick = () => {
            const nameRaw = prompt(I18n.t('weibo.account_prompt_name', '请输入账号名'));
            if (nameRaw === null) return;
            const name = nameRaw.trim();
            if (!name) return;
            const handleRaw = prompt(I18n.t('weibo.account_prompt_handle', '请输入 @ 名（不含 @）'));
            if (handleRaw === null) return;
            const handle = handleRaw.trim();
            if (!handle) return;
            const newAcc = {
                id: 'acc_' + this._uuid(),
                name,
                handle: handle.replace(/^@/, ''),
                bio: '',
                avatarLetter: name[0],
                avatarColor: this._randomAccountColor(),
                isVerified: false,
                createdAt: Date.now()
            };
            AppState.data.weiboData.accounts.push(newAcc);
            AppState.data.weiboData.currentAccountId = newAcc.id;
            Utils.saveData();
            this._closeSubScreen('wbAccountModal');
            this.renderProfile();
            Utils.showToast(I18n.t('weibo.account_created', '账号已创建并切换'));
        };
    },

    _randomAccountColor() {
        const colors = ['#ff8200', '#ff5544', '#2196f3', '#4caf50', '#9c27b0', '#ff6b9d', '#00bcd4'];
        return colors[Math.floor(Math.random() * colors.length)];
    },

    // ========== Tab 2: 发现（热搜 + 超话 + 热门） ==========

    renderDiscover() {
        const screen = document.getElementById('weiboTabDiscover');
        if (!screen) return;
        const sub = this._discoverSubTab || 'trend';
        const wd = AppState.data.weiboData;

        screen.innerHTML = `
            <div class="wb-discover-search">
                <div class="wb-search-box" id="wbDiscoverSearchEntry">
                    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.35-4.35"/></svg>
                    <span class="wb-search-placeholder">${I18n.t('weibo.discover_search_placeholder', '热搜：搜索关键词')}</span>
                </div>
            </div>
            <div class="wb-discover-subtabs">
                <button class="wb-subtab ${sub === 'trend' ? 'active' : ''}" data-sub="trend">${I18n.t('weibo.discover_trend', '趋势')}</button>
                <button class="wb-subtab ${sub === 'topic' ? 'active' : ''}" data-sub="topic">${I18n.t('weibo.discover_topic', '超话')}</button>
                <button class="wb-subtab ${sub === 'popular' ? 'active' : ''}" data-sub="popular">${I18n.t('weibo.discover_popular', '热门')}</button>
            </div>
            <div class="wb-discover-content" id="wbDiscoverContent"></div>
        `;
        screen.querySelectorAll('.wb-subtab').forEach(btn => {
            btn.onclick = () => {
                this._discoverSubTab = btn.dataset.sub;
                this.renderDiscover();
            };
        });
        const entry = document.getElementById('wbDiscoverSearchEntry');
        if (entry) entry.onclick = () => this.openSearch();
        this._renderDiscoverContent(sub);

        if ((wd.hotsearch || []).length === 0 && sub === 'trend') {
            setTimeout(() => this._maybeSeedHotsearch(), 500);
        }
        if (sub === 'topic') {
            this._maybeSeedTopics();
            this._renderTopicList(document.getElementById('wbDiscoverContent'));
        }
    },

    _renderDiscoverContent(sub) {
        const container = document.getElementById('wbDiscoverContent');
        if (!container) return;
        const wd = AppState.data.weiboData;

        if (sub === 'trend') {
            const hot = wd.hotsearch || [];
            const entries = `
                <div class="wb-quick-entries">
                    <div class="wb-quick-circle wb-quick-link" data-entry="popular">
                        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/></svg>
                        <span>${I18n.t('weibo.entry_ranking', '榜单')}</span>
                    </div>
                    <div class="wb-quick-circle">
                        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>
                        <span>${I18n.t('weibo.entry_city', '同城')}</span>
                    </div>
                    <div class="wb-quick-circle wb-quick-link" data-entry="topic">
                        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
                        <span>${I18n.t('weibo.entry_topic_plaza', '超话社区')}</span>
                    </div>
                </div>
            `;
            const hotsearchHtml = hot.length === 0
                ? `<div class="wb-empty">${I18n.t('weibo.hotsearch_empty', '暂无热搜、剧情更新后会自动生成')}</div>`
                : `
                    <div class="wb-hot-header">
                        <span>${I18n.t('weibo.hotsearch_title', '微博热搜')}</span>
                        <span class="wb-hot-all">${I18n.t('weibo.hotsearch_all', '全部')} ›</span>
                    </div>
                    <div class="wb-hot-list">
                        ${hot.slice(0, 10).map((h, i) => `
                            <div class="wb-hot-item" data-hot-title="${this._escapeHtml(h.title)}" data-hot-type="${this._escapeHtml(h.type || '')}">
                                <span class="wb-hot-rank ${i < 3 ? 'top' : ''}">${i + 1}</span>
                                <span class="wb-hot-title">${this._escapeHtml(h.title)}</span>
                                ${this._HOT_TAGS.includes(h.tag) ? `<span class="wb-hot-tag wb-hot-tag-${h.tag}">${h.tag === 'hot' ? I18n.t('weibo.hot_tag_hot', '热') : h.tag === 'new' ? I18n.t('weibo.hot_tag_new', '新') : I18n.t('weibo.hot_tag_boom', '爆')}</span>` : ''}
                            </div>
                        `).join('')}
                    </div>
                `;
            container.innerHTML = entries + hotsearchHtml;
            container.querySelectorAll('.wb-hot-item').forEach(el => {
                el.onclick = () => this.openSearch(el.dataset.hotTitle, el.dataset.hotType || null);
            });
            // 快捷入口：榜单 → 「热门」子标签（按赞数排的那一页）；超话社区 → 「超话」子标签
            container.querySelectorAll('.wb-quick-link').forEach(el => {
                el.onclick = () => this._openDiscoverSub(el.dataset.entry);
            });
        } else if (sub === 'popular') {
            const posts = (wd.posts || []).slice().sort((a, b) => (b.stats?.likes || 0) - (a.stats?.likes || 0));
            container.innerHTML = posts.length === 0
                ? `<div class="wb-empty">${I18n.t('weibo.popular_empty', '暂无热门、剧情更新后会自动生成')}</div>`
                : `<div class="wb-feed">${posts.slice(0, 20).map(p => this._renderPostCard(p)).join('')}</div>`;
            this._bindCardActions(container);
        }
        // topic 分支由 renderDiscover 调用 _renderTopicList
    },

    _renderTopicList(container) {
        if (!container) return;
        const wd = AppState.data.weiboData;
        const topics = wd.topics || [];
        const followed = wd.followedTopicIds || [];
        if (topics.length === 0) {
            container.innerHTML = `<div class="wb-empty">${I18n.t('weibo.topic_empty', '暂无超话、剧情中加入作品/CP 后会自动生成')}</div>`;
            return;
        }

        const followedTopics = topics.filter(t => followed.includes(t.id));
        const recommendedTopics = topics.filter(t => !followed.includes(t.id));

        container.innerHTML = `
            ${followedTopics.length > 0 ? `
                <div class="wb-topic-section-title">${I18n.t('weibo.topic_followed', '我关注的超话')}</div>
                ${followedTopics.map(t => this._renderTopicCard(t, true)).join('')}
            ` : ''}
            ${recommendedTopics.length > 0 ? `
                <div class="wb-topic-section-title">${I18n.t('weibo.topic_recommended', '推荐超话')}</div>
                ${recommendedTopics.map(t => this._renderTopicCard(t, false)).join('')}
            ` : ''}
        `;
        container.querySelectorAll('.wb-topic-card').forEach(el => {
            el.onclick = (e) => {
                if (e.target.classList.contains('wb-topic-follow')) return;
                this.openTopic(el.dataset.topicId);
            };
        });
        container.querySelectorAll('.wb-topic-follow').forEach(btn => {
            btn.onclick = (e) => {
                e.stopPropagation();
                this._toggleTopicFollow(btn.dataset.topicId);
            };
        });
    },

    _renderTopicCard(topic, isFollowed) {
        const typeIcon = topic.type === 'production' ? '《》' : topic.type === 'cp' ? '✕' : '★';
        return `
            <div class="wb-topic-card" data-topic-id="${topic.id}">
                <div class="wb-topic-cover" style="background:${topic.coverColor || '#ff8200'}">${typeIcon}</div>
                <div class="wb-topic-meta">
                    <div class="wb-topic-name">${this._escapeHtml(topic.name)}</div>
                    <div class="wb-topic-stats">
                        <span>${topic.memberCount || 0} ${I18n.t('weibo.topic_members', '成员')}</span>
                        <span>${this._topicPostCount(topic)} ${I18n.t('weibo.topic_posts', '帖子')}</span>
                    </div>
                </div>
                <button class="wb-topic-follow" data-topic-id="${topic.id}">${isFollowed ? '✓' : I18n.t('weibo.btn_follow', '关注')}</button>
            </div>
        `;
    },

    _toggleTopicFollow(topicId) {
        const wd = AppState.data.weiboData;
        const followed = wd.followedTopicIds || [];
        const idx = followed.indexOf(topicId);
        if (idx >= 0) followed.splice(idx, 1);
        else followed.push(topicId);
        wd.followedTopicIds = followed;
        Utils.saveData();
        this._renderTopicList(document.getElementById('wbDiscoverContent'));
    },

    openTopic(topicId) {
        const wd = AppState.data.weiboData;
        const topic = (wd.topics || []).find(t => t.id === topicId);
        if (!topic) return;
        this._currentTopicId = topicId; // v2.73.10: 记录当前打开的 topic、_handleLike 可用来重渲
        const posts = (wd.posts || []).filter(p => this._postInTopic(p, topic));
        const isFollowed = (wd.followedTopicIds || []).includes(topicId);

        // 帖子不够时给一个按钮、用户点了才生成（不再进超话就自动调模型）
        const canSeed = posts.length < 3 && (wd.fanFriends || []).length > 0;
        const seeding = Utils.isLocked(this._topicSeedLockKey(topicId));
        const seedBtnHtml = canSeed
            ? `<div class="wb-detail-more-wrap"><button class="wb-detail-more-btn" id="wbTopicSeedBtn"${seeding ? ' disabled' : ''}>${seeding ? I18n.t('weibo.detail_loading_more', '生成中…') : I18n.t('weibo.topic_seed_btn', '＋ 加载更多帖子')}</button></div>`
            : '';
        const emptyHtml = `<div class="wb-empty wb-topic-empty-state" id="wbTopicEmptyState">${I18n.t('weibo.topic_empty_posts', '该超话还没有微博')}</div>`;
        const feedHtml = (posts.length > 0
            ? posts.map(p => this._renderPostCard(p)).join('')
            : emptyHtml) + seedBtnHtml;

        const inner = `
            <div class="wb-modal-bar">
                <button class="wb-modal-close" id="wbTopicBack">‹</button>
                <div class="wb-modal-title">#${this._escapeHtml(topic.name)}#</div>
                <button class="wb-topic-follow-big" data-topic-id="${topicId}">${isFollowed ? '✓ ' + I18n.t('weibo.topic_already_followed', '已关注') : I18n.t('weibo.btn_follow', '关注')}</button>
            </div>
            <div class="wb-modal-body">
                <div class="wb-topic-header">
                    <div class="wb-topic-cover wb-topic-cover-big" style="background:${topic.coverColor || '#ff8200'}">
                        ${topic.type === 'production' ? '《》' : topic.type === 'cp' ? '✕' : '★'}
                    </div>
                    <div class="wb-topic-info">
                        <div class="wb-topic-name-big">${this._escapeHtml(topic.name)}</div>
                        <div class="wb-topic-desc">${this._escapeHtml(topic.description || '')}</div>
                        <div class="wb-topic-stats">
                            <span>${topic.memberCount || 0} ${I18n.t('weibo.topic_members', '成员')}</span>
                            <span id="wbTopicPostCount">${posts.length} ${I18n.t('weibo.topic_posts', '帖子')}</span>
                        </div>
                    </div>
                </div>
                <div class="wb-feed" id="wbTopicFeed">${feedHtml}</div>
            </div>
        `;
        // 用 sub-screen 模式覆盖底部 nav（仿真真微博的全屏跳转）— 替代旧的 body insertAdjacentHTML modal
        const node = this._openSubScreen('wbTopicSubScreen', inner);
        if (!node) return;

        document.getElementById('wbTopicBack').onclick = () => this._closeSubScreen('wbTopicSubScreen');
        node.querySelector('.wb-topic-follow-big').onclick = () => {
            this._toggleTopicFollow(topicId);
            this._closeSubScreen('wbTopicSubScreen');
            this.openTopic(topicId);
        };
        this._bindCardActions(node);
        const seedBtn = document.getElementById('wbTopicSeedBtn');
        if (seedBtn) seedBtn.onclick = () => this._seedTopicByUser(topicId);
    },

    _topicSeedLockKey(topicId) {
        return 'weibo-topic-seed-' + topicId;
    },

    // 超话页「加载更多帖子」：用户点了才调一次模型；生成完如果还在这个超话就重画
    async _seedTopicByUser(topicId) {
        const key = this._topicSeedLockKey(topicId);
        let added = 0;
        let failed = false;
        const res = await Utils.withLock(key, async () => {
            this._rerenderTopicIfOpen(topicId);   // 按钮置灰
            try {
                added = await this._lazySeedTopicPosts(topicId);
            } catch (err) {
                console.warn('[Weibo topic seed] failed', err);
                failed = true;
            }
        }, () => Utils.showToast(I18n.t('weibo.topic_seed_in_progress', '正在生成中、请稍候')));
        if (!res.ran) return 0;
        if (failed || added === 0) Utils.showToast(I18n.t('weibo.topic_seed_failed', '生成失败、请稍后重试'));
        this._rerenderTopicIfOpen(topicId);
        return added;
    },

    _rerenderTopicIfOpen(topicId) {
        if (this._currentTopicId !== topicId) return;
        this._rerenderSubScreenInPlace('wbTopicSubScreen', () => this.openTopic(topicId));
    },

    // 拉一批该超话的博文：单 LLM 请求拿 3-5 条、复用批量 prompt 同款 ---WEIBO--- 分隔 + REPLY、topicIds 兜底含该 topic
    // 只由 _seedTopicByUser（用户点按钮）调用。返回新增条数
    async _lazySeedTopicPosts(topicId) {
        const wd = AppState.data.weiboData;
        const topic = (wd.topics || []).find(t => t.id === topicId);
        if (!topic) return 0;
        let allNpcs = (wd.fanFriends || []).filter(f => f.type !== 'official');
        // 周边闸门：官方没发周边时团长／代购没有业务可发（同 _generateNpcWeibos）
        if (!this._getMerchGate().hasAnyGoods) allNpcs = allNpcs.filter(f => f.type !== 'group_organizer' && f.type !== 'daigou');
        if (allNpcs.length === 0) return 0;

        // 按 topic.type 偏向挑 NPC：CP 超话偏 cp_fan / fan_writer、作品超话偏 daily_fan / info_station / fan_artist、角色超话偏 cp_fan / fan_writer / daily_fan
        const preferredByType = {
            cp: ['cp_fan', 'fan_writer', 'daily_fan'],
            production: ['daily_fan', 'info_station', 'fan_artist', 'cp_fan'],
            character: ['cp_fan', 'fan_writer', 'daily_fan']
        };
        const preferred = preferredByType[topic.type] || ['daily_fan', 'cp_fan', 'fan_writer'];
        const weighted = allNpcs.filter(n => preferred.includes(n.type));
        const pool = weighted.length >= 3 ? weighted : allNpcs;

        const picks = this._pickDiverseNpcs(pool, 4);
        if (picks.length === 0) return 0;

        const prompt = this._buildTopicLazySeedPrompt(picks, topic);
        const raw = await this._callLLM(prompt);
        const blocks = this._parseWeiboBatch(raw, picks);
        if (blocks.length === 0) return 0;

        const posts = blocks.map((b, i) => {
            const post = this._buildPostFromBlock(b, i);
            // 强制 topicIds 含该 topic（兜底、避免 LLM 漏写 #name#）
            if (!post.topicIds.includes(topic.name) && !post.topicIds.includes(topicId)) {
                post.topicIds.push(topic.name);
            }
            return post;
        });
        posts.forEach(p => wd.posts.unshift(p));
        Utils.saveData();
        if (typeof CnImage !== 'undefined') CnImage.generate('weibo', posts);
        return posts.length;
    },

    _buildTopicLazySeedPrompt(npcs, topic) {
        const cp = AppState.data.broadcast?.cpSettings || {};
        const worldCtx = this._getWorldContext();
        const topicTypeLabel = topic.type === 'cp' ? 'CP 超话' : topic.type === 'production' ? '作品超话' : '角色超话';
        const merchGate = this._getMerchGate();

        const npcLines = npcs.map((n, i) => {
            const tags = Array.isArray(n.contentTags) ? n.contentTags : [];
            return `[N${i + 1}] ${n.name} (@${n.handle}) | type=${n.type} | 粉丝 ${n.followerCount || 0} | 简介：${n.bio} | 偏好：${tags.join('、')}`;
        }).join('\n');

        // 超话里已经有的帖：别再发重复的内容
        const existing = (AppState.data.weiboData?.posts || []).filter(p => this._postInTopic(p, topic))
            .slice(0, 6)
            .map(p => `・${String(p.content || '').replace(/\n/g, ' ').slice(0, 40)}`);
        const existingBlock = existing.length ? `\n【超话里已经有的帖（不要重复这些内容）】\n${existing.join('\n')}\n` : '';

        // v2.312 画手配图：没启用、或这批没有画手时是 null，下面几处都不加东西
        const img = (typeof CnImage !== 'undefined') ? CnImage.promptParts('weibo', npcs) : null;

        return `你在模拟中国微博「${topic.name}」超话（${topicTypeLabel}）内部的讨论流、按下方 NPC 列表生成 ${npcs.length} 条发在这个超话里的博文。

【超话信息】
- 名称：${topic.name}
- 简介：${topic.description || '（未填）'}
- 类型：${topicTypeLabel}

【世界观】
${worldCtx}
${cp.productionName ? `主要作品：《${cp.productionName}》` : ''}
${cp.cpNickname ? `主要 CP：${cp.cpNickname}` : ''}
${this._snsRulesBlock()}
【NPC 列表】
${npcLines}
${existingBlock}
【内容要求】
- 都是发在「${topic.name}」超话里的博文、和超话的主题有关；每个人按自己的 type、简介和偏好选不同的切入点
- 画手（fan_artist）的博文会带一张配图、正文按配了图的样子写
${merchGate.promptGateText}

【生态底色】
- 中国微博、不是日本推特：半公开广场感、更吵、更碎、更快、情绪更外露
- 不是营销号 / AI 总结 / 宣传文案 — 真实用户随手发
- 每个人的用语、标点、长短、情绪各不相同、短帖也是常态

【底线】
- 不评判其他粉丝群体 / 不贬低其他作品（cp_fan 允许低浓度阴阳对家 CP、但不指向具体 NPC 真名）
- 不主动提及现实政治 / 性别议题

【铁律】必须使用简体中文输出、严禁繁体字 / 日语 / 英语整句。${img ? img.iron : ''}

【严格输出格式】对每个 NPC 用 ---WEIBO--- 分隔：
---WEIBO---
TAG: [N1]
CONTENT:
[微博正文]
${img ? img.format + '\n' : ''}REPLY_1: [评论者昵称]|[简体中文评论]
REPLY_2: [评论者昵称]|[简体中文评论]
...
---WEIBO---
TAG: [N2]
...

评论数跟着博主热度和博文内容走、冷门的可以没有评论（那就不写 REPLY 行）；评论长短拉开、跟着帖子内容走。
不要输出 JSON、不要 markdown 代码块、不要 prefix、不要其他说明文字。${img ? '\n\n' + img.rules : ''}`;
    },

    // ========== Tab 3: 消息（@/评论/赞/私信） ==========

    renderNotif() {
        const screen = document.getElementById('weiboTabNotif');
        if (!screen) return;
        const sub = this._notifSubTab || 'mention';
        const notif = AppState.data.weiboData?.notifications || {};
        // 先清孤儿 loading 占位再算未读、防上次生成中关 App 落盘的占位被计入徽章 / 显示成「……」预览
        this._sweepDmLoadingOrphans(notif.dms);
        const dmUnread = (notif.dms || []).reduce((n, d) => n + ((d.messages || []).filter(m => m.from !== 'me' && m.createdAt > (d.lastReadAt || 0)).length), 0);

        screen.innerHTML = `
            <div class="wb-notif-subtabs">
                <button class="wb-notif-tab ${sub === 'mention' ? 'active' : ''}" data-sub="mention">@${I18n.t('weibo.notif_mention', '我的')}</button>
                <button class="wb-notif-tab ${sub === 'comment' ? 'active' : ''}" data-sub="comment">${I18n.t('weibo.notif_comment', '评论')}</button>
                <button class="wb-notif-tab ${sub === 'like' ? 'active' : ''}" data-sub="like">${I18n.t('weibo.notif_like', '赞')}</button>
                <button class="wb-notif-tab ${sub === 'dm' ? 'active' : ''}" data-sub="dm">${I18n.t('weibo.notif_dm', '私信')} ${dmUnread > 0 ? `<span class="wb-badge">${dmUnread}</span>` : ''}</button>
            </div>
            <div class="wb-notif-content" id="wbNotifContent"></div>
        `;
        screen.querySelectorAll('.wb-notif-tab').forEach(btn => {
            btn.onclick = () => {
                this._notifSubTab = btn.dataset.sub;
                this.renderNotif();
            };
        });
        this._renderNotifContent(sub);
    },

    _renderNotifContent(sub) {
        const container = document.getElementById('wbNotifContent');
        if (!container) return;
        const notif = AppState.data.weiboData?.notifications || {};

        if (sub === 'mention') {
            const items = notif.mentions || [];
            container.innerHTML = items.length === 0
                ? `<div class="wb-empty">${I18n.t('weibo.notif_empty_mention', '还没有人 @ 你')}</div>`
                : items.map(m => this._renderNotifItem(m, 'mention')).join('');
        } else if (sub === 'comment') {
            const items = notif.comments || [];
            container.innerHTML = items.length === 0
                ? `<div class="wb-empty">${I18n.t('weibo.notif_empty_comment', '还没有人评论你')}</div>`
                : items.map(c => this._renderNotifItem(c, 'comment')).join('');
        } else if (sub === 'like') {
            const items = notif.likes || [];
            container.innerHTML = items.length === 0
                ? `<div class="wb-empty">${I18n.t('weibo.notif_empty_like', '还没有人点赞')}</div>`
                : `<div class="wb-like-header">${I18n.t('weibo.notif_like_count', '共 {n} 人赞了你').replace('{n}', items.length)}</div>`
                  + items.map(l => this._renderLikeItem(l)).join('');
        } else if (sub === 'dm') {
            const followed = this._getFollowedNpcIds();
            const dms = notif.dms || [];
            const knownDms = dms.filter(d => followed.includes(d.npcId));
            const strangerDms = dms.filter(d => !followed.includes(d.npcId));

            container.innerHTML = `
                ${strangerDms.length > 0 ? `
                    <div class="wb-stranger-entry" id="wbStrangerEntry">
                        <span>${I18n.t('weibo.notif_stranger_dms', '陌生人私信')} (${strangerDms.length})</span>
                        <span>›</span>
                    </div>
                ` : ''}
                ${knownDms.length > 0
                    ? knownDms.map(d => this._renderDmItem(d)).join('')
                    : `<div class="wb-empty">${I18n.t('weibo.notif_empty_dm', '还没有私信')}</div>`
                }
            `;
            const stranger = document.getElementById('wbStrangerEntry');
            if (stranger) stranger.onclick = () => this._showStrangerDms(strangerDms);
        }

        // v2.177.0 修 1-1：消息tab整体交互绑定 —— 通知项跳原博、感谢Ta回礼、私信项开会话
        container.querySelectorAll('.wb-notif-item, .wb-like-item').forEach(el => {
            el.onclick = () => this._openNotifTarget(el.dataset.id, el.dataset.kind);
        });
        container.querySelectorAll('.wb-notif-thanks').forEach(btn => {
            btn.onclick = (e) => {
                e.stopPropagation();
                this._thankLike(btn.dataset.id);
            };
        });
        container.querySelectorAll('.wb-dm-item').forEach(el => {
            el.onclick = () => this._openDmThread(el.dataset.dmId);
        });
    },

    _renderNotifItem(item, kind) {
        const npc = (AppState.data.weiboData.fanFriends || []).find(f => f.id === item.fromNpcId);
        if (!npc) return '';
        const post = (AppState.data.weiboData.posts || []).find(p => p.id === item.postId);
        return `
            <div class="wb-notif-item" data-id="${item.id}" data-kind="${kind}">
                <div class="wb-avatar" style="background:${npc.avatarColor}">${npc.name[0]}</div>
                <div class="wb-notif-body">
                    <div class="wb-notif-head">
                        <span class="wb-notif-name">${this._escapeHtml(npc.name)}</span>
                        <span class="wb-notif-time">${this._formatTime(item.createdAt)}</span>
                    </div>
                    <div class="wb-notif-text">${kind === 'mention' ? '@你 ' : ''}${this._escapeHtml(item.content || '')}</div>
                    ${post ? `<div class="wb-notif-quote">${this._escapeHtml((post.content || '').slice(0, 60))}</div>` : ''}
                </div>
            </div>
        `;
    },

    _renderLikeItem(like) {
        const npc = (AppState.data.weiboData.fanFriends || []).find(f => f.id === like.fromNpcId);
        if (!npc) return '';
        const post = (AppState.data.weiboData.posts || []).find(p => p.id === like.postId);
        return `
            <div class="wb-like-item" data-id="${like.id}" data-kind="like">
                <div class="wb-avatar" style="background:${npc.avatarColor}">${npc.name[0]}</div>
                <div class="wb-like-body">
                    <div class="wb-notif-head">
                        <span class="wb-notif-name">${this._escapeHtml(npc.name)}</span>
                        <span class="wb-notif-time">${this._formatTime(like.createdAt)}</span>
                    </div>
                    <div class="wb-notif-text">${I18n.t('weibo.notif_like_label', '赞了你的微博')}</div>
                    ${post ? `<div class="wb-notif-quote">${this._escapeHtml((post.content || '').slice(0, 60))}</div>` : `<div class="wb-notif-quote">${I18n.t('weibo.notif_post_deleted', '微博已被删除')}</div>`}
                    <button class="wb-notif-thanks${like.thanked ? ' thanked' : ''}" data-id="${like.id}"${like.thanked ? ' disabled' : ''}>${like.thanked ? I18n.t('weibo.notif_thanked', '已感谢') : I18n.t('weibo.notif_thanks', '感谢 Ta')}</button>
                </div>
            </div>
        `;
    },

    _renderDmItem(d) {
        const npc = (AppState.data.weiboData.fanFriends || []).find(f => f.id === d.npcId);
        if (!npc) return '';
        const last = (d.messages || []).slice(-1)[0];
        return `
            <div class="wb-dm-item" data-dm-id="${d.id}">
                <div class="wb-avatar" style="background:${npc.avatarColor}">${npc.name[0]}</div>
                <div class="wb-dm-body">
                    <div class="wb-notif-head">
                        <span class="wb-notif-name">${this._escapeHtml(npc.name)}</span>
                        <span class="wb-notif-time">${this._formatTime(last?.createdAt || d.lastReadAt || Date.now())}</span>
                    </div>
                    <div class="wb-dm-preview">${this._escapeHtml((last?.content || '').slice(0, 50))}</div>
                </div>
            </div>
        `;
    },

    // v2.178.0 修 2-3：迁移到 _openSubScreen 体系（原 body insertAdjacentHTML 挂载不在 #weibo.wb-dark 容器内、不跟深色模式）
    // 顺手绑上 .wb-dm-item 点击 → _openDmThread（原来漏绑、陌生人私信列表项点击无反应）
    _showStrangerDms(strangerDms) {
        const html = `
                <div class="wb-modal-bar">
                    <button class="wb-modal-close" id="wbStrangerClose">‹</button>
                    <div class="wb-modal-title">${I18n.t('weibo.stranger_dms_title', '陌生人私信')}</div>
                    <span></span>
                </div>
                <div class="wb-modal-body">
                    ${strangerDms.map(d => this._renderDmItem(d)).join('')}
                </div>
        `;
        const node = this._openSubScreen('wbStrangerDmsSubScreen', html);
        if (!node) return;
        document.getElementById('wbStrangerClose').onclick = () => this._closeSubScreen('wbStrangerDmsSubScreen');
        node.querySelectorAll('.wb-dm-item').forEach(el => {
            el.onclick = () => this._openDmThread(el.dataset.dmId);
        });
    },

    // ========== v2.177.0 修 1-1：消息tab交互 ==========

    // 通知项（@我的/评论/赞）点击 → 跳原博文详情；博文已不存在则 toast 兜底
    _openNotifTarget(id, kind) {
        if (!id) return;
        const wd = AppState.data.weiboData;
        const notif = wd?.notifications || {};
        const list = kind === 'mention' ? (notif.mentions || [])
            : kind === 'like' ? (notif.likes || [])
            : (notif.comments || []);
        const item = list.find(i => i.id === id);
        if (!item) return;
        const postExists = item.postId && (
            (wd.posts || []).some(p => p.id === item.postId)
            || (this._searchResults || []).some(p => p.id === item.postId)
        );
        if (postExists) {
            this.openPostDetail(item.postId);
        } else {
            Utils.showToast(I18n.t('weibo.notif_post_deleted', '微博已被删除'));
        }
    },

    // 「感谢 Ta」→ toast 回礼 + 标记 thanked（轻量本地状态、不改动既有 like 数据结构其它字段）
    _thankLike(likeId) {
        const notif = AppState.data.weiboData?.notifications;
        const like = (notif?.likes || []).find(l => l.id === likeId);
        if (!like || like.thanked) return;
        like.thanked = true;
        Utils.saveData();
        Utils.showToast(I18n.t('weibo.notif_thanks_sent', '已送出感谢'));
        this._renderNotifContent('like');
    },

    // 私信项点击 → 最简会话页（历史消息 + 回复 + NPC 轻量异步回复）；打开即清未读
    _openDmThread(dmId) {
        if (!dmId) return;
        const wd = AppState.data.weiboData;
        const dm = (wd?.notifications?.dms || []).find(d => d.id === dmId);
        if (!dm) return;
        const npc = (wd.fanFriends || []).find(f => f.id === dm.npcId);
        if (!npc) return;

        dm.lastReadAt = Date.now();
        Utils.saveData();

        const inner = `
            <div class="wb-modal-bar">
                <button class="wb-modal-close" id="wbDmThreadBack">‹</button>
                <div class="wb-modal-title">${this._escapeHtml(npc.name)}</div>
                <span></span>
            </div>
            <div class="wb-dm-thread-body" id="wbDmThreadBody"></div>
            <div class="wb-dm-thread-input-bar">
                <input type="text" id="wbDmThreadInput" class="wb-dm-thread-input" placeholder="${I18n.t('weibo.dm_input_placeholder', '发送私信…')}" maxlength="200">
                <button class="wb-dm-thread-send" id="wbDmThreadSend">${I18n.t('weibo.dm_send', '发送')}</button>
            </div>
        `;
        const node = this._openSubScreen('wbDmThreadSubScreen', inner);
        if (!node) return;
        // 记下当前打开的会话 id、供 _triggerDmReply 异步回调校验（防 A 会话回复串进 B 窗口 / B 被看着时 A 误标已读）
        node.dataset.dmId = dm.id;
        document.getElementById('wbDmThreadBack').onclick = () => {
            this._closeSubScreen('wbDmThreadSubScreen');
            // 返回消息列表：重渲染让未读徽章消失
            if (this.currentTab === 'notif') this.renderNotif();
        };
        this._renderDmThreadMessages(dm, npc);

        const input = document.getElementById('wbDmThreadInput');
        const sendBtn = document.getElementById('wbDmThreadSend');
        const send = () => this._sendDmMessage(dm.id);
        if (sendBtn) sendBtn.onclick = send;
        if (input) {
            input.onkeydown = (e) => {
                if (e.key === 'Enter') { e.preventDefault(); send(); }
            };
        }
    },

    // 私信子屏是否正开着 dmId 这条会话（dataset 值是字符串、dm.id 本身即 'dm_' 前缀字符串，String() 对齐类型防漂移）
    _isDmThreadOpen(dmId) {
        const node = document.getElementById('wbDmThreadSubScreen');
        return !!node && node.dataset.dmId === String(dmId);
    },

    // 清扫遗留 loading 占位：生成中途关 App 会把 _loading 占位落盘（saveData 防抖/退出兜底），
    // 重开后 _dmReplyPending 已空 → 孤儿占位在此静默移除；生成在途时 Map 里 dmId 计数 >0 不会误伤
    // （参照 lofter._buildCommentRenderList 同款清扫）
    _sweepDmLoadingOrphans(dms) {
        let cleaned = false;
        (dms || []).forEach(d => {
            if (!Array.isArray(d.messages) || !d.messages.some(m => m._loading)) return;
            if (this._dmReplyPending && this._dmReplyPending.has(d.id)) return;
            d.messages = d.messages.filter(m => !m._loading);
            cleaned = true;
        });
        if (cleaned) Utils.saveData();
        return cleaned;
    },

    _renderDmThreadMessages(dm, npc) {
        const body = document.getElementById('wbDmThreadBody');
        if (!body) return;
        this._sweepDmLoadingOrphans([dm]);
        const msgs = dm.messages || [];
        body.innerHTML = msgs.length > 0
            ? msgs.map(m => {
                const mine = m.from === 'me';
                return `
                    <div class="wb-dm-bubble-row ${mine ? 'me' : 'them'}${m._loading ? ' wb-dm-bubble-loading' : ''}">
                        ${!mine ? `<div class="wb-avatar wb-avatar-sm" style="background:${npc.avatarColor}">${npc.name[0]}</div>` : ''}
                        <div class="wb-dm-bubble ${mine ? 'wb-dm-bubble-me' : 'wb-dm-bubble-them'}">
                            <div class="wb-dm-bubble-text">${this._escapeHtml(m.content || '')}</div>
                            ${m._loading ? '' : `<div class="wb-dm-bubble-time">${this._formatTime(m.createdAt)}</div>`}
                        </div>
                    </div>
                `;
            }).join('')
            : `<div class="wb-empty">${I18n.t('weibo.notif_empty_dm', '还没有私信')}</div>`;
        body.scrollTop = body.scrollHeight;
    },

    _sendDmMessage(dmId) {
        const wd = AppState.data.weiboData;
        const dm = (wd?.notifications?.dms || []).find(d => d.id === dmId);
        if (!dm) return;
        const npc = (wd.fanFriends || []).find(f => f.id === dm.npcId);
        if (!npc) return;
        const input = document.getElementById('wbDmThreadInput');
        const text = (input?.value || '').trim();
        if (!text) return;

        dm.messages = dm.messages || [];
        dm.messages.push({ from: 'me', content: text, createdAt: Date.now() });
        dm.lastReadAt = Date.now();
        Utils.saveData();
        if (input) input.value = '';
        this._renderDmThreadMessages(dm, npc);

        this._triggerDmReply(dm.id, npc, text);
    },

    // NPC 轻量异步回复：单次 LLM 调用（同 _generateNpcComment 模式）、loading 占位、失败静默移除
    async _triggerDmReply(dmId, npc, userText) {
        const wd = AppState.data.weiboData;
        let dm = (wd?.notifications?.dms || []).find(d => d.id === dmId);
        if (!dm) return;
        const loadingMsg = { from: npc.id, content: '……', createdAt: Date.now(), _loading: true };
        dm.messages = dm.messages || [];
        // 在途标记：Map<dmId, count> 而非 Set —— 同会话连发时每条在途各自 +1/-1，归零才摘除保护，
        // 防第一条 resolve 后 finally 清掉整个 dmId 保护、误伤同会话仍在途的第二条 loading 占位（被 sweep 当孤儿清掉）。
        // 关 App 重启后 Map 天然为空 → 落盘孤儿仍会被清扫。
        this._dmReplyPending = this._dmReplyPending || new Map();
        this._dmReplyPending.set(dmId, (this._dmReplyPending.get(dmId) || 0) + 1);
        dm.messages.push(loadingMsg);
        if (this._isDmThreadOpen(dmId)) this._renderDmThreadMessages(dm, npc);

        let reply = null;
        try {
            reply = await this._generateNpcDmReply(npc, userText, dm).catch(() => null);
        } finally {
            const remaining = (this._dmReplyPending.get(dmId) || 1) - 1;
            if (remaining <= 0) this._dmReplyPending.delete(dmId);
            else this._dmReplyPending.set(dmId, remaining);
        }

        dm = (AppState.data.weiboData?.notifications?.dms || []).find(d => d.id === dmId);
        if (!dm) return;
        const idx = dm.messages.indexOf(loadingMsg);
        if (idx === -1) return; // 会话数据已变化（如被清空），静默放弃
        if (reply) {
            dm.messages[idx] = { from: npc.id, content: reply, createdAt: Date.now() };
            // 会话仍开着且开的正是这条会话 = 用户已读，避免刚回的这条被计入未读徽章（开着别的会话不算已读）
            if (this._isDmThreadOpen(dmId)) dm.lastReadAt = Date.now();
        } else {
            dm.messages.splice(idx, 1);
        }
        Utils.saveData();
        if (this._isDmThreadOpen(dmId)) this._renderDmThreadMessages(dm, npc);
        if (this.currentTab === 'notif') this.renderNotif();
    },

    // dm：会话对象。带最近几条前文；NPC 主动私信时记过是哪条微博（dm.postId），一起给
    async _generateNpcDmReply(npc, userText, dm = null) {
        const wd = AppState.data.weiboData || {};
        const worldCtx = this._getWorldContext();
        const tags = Array.isArray(npc.contentTags) ? npc.contentTags : [];
        const history = ((dm && dm.messages) || [])
            .filter(m => !m._loading && m.content)
            .slice(-9, -1)   // 最后一条是这次对方说的话，单独给
            .map(m => `${m.from === 'me' ? '对方' : '你'}：${String(m.content).replace(/\n/g, ' ').slice(0, 120)}`);
        const srcPost = dm && dm.postId ? (wd.posts || []).find(p => p.id === dm.postId) : null;
        const prompt = `你是中国微博用户「${npc.name}」(@${npc.handle})、type=${npc.type || 'daily_fan'}、简介：${npc.bio}${tags.length ? '、偏好：' + tags.join('、') : ''}。

【世界观】
${worldCtx || '（未设定）'}
${(typeof Utils !== 'undefined' && Utils.PROMPTS) ? Utils.PROMPTS.infoAccessRule() : ''}（以上日文段落是内容约束、输出仍用简体中文。）
${this._getMerchGate().promptGateText}
${srcPost ? `你是看了对方这条微博来私信的：${String(srcPost.content || '').replace(/\n/g, ' ').slice(0, 150)}\n` : ''}${history.length ? `【之前的私信】\n${history.join('\n')}\n` : ''}
对方刚通过私信对你说：「${userText.slice(0, 200)}」
请回一条私信、语气自然、贴合你的人设、接得上前面的对话。
【铁律】必须使用简体中文输出。严禁繁体字、严禁日语、严禁英语整句。
直接输出回复文字、不要引号、不要 prefix。`;
        const raw = await this._callLLM(prompt, { temperature: 0.9 });
        return this._cleanShortReply(raw, npc.name);
    },

    // ========== Phase 2: NPC 池 + 种子播种 ==========

    // 世界观用中性口径（不带【论坛规则】和写给论坛 NPC 的讨论指示；世界书／剧情时间线／官方情报照旧）
    _getWorldContext() {
        if (typeof Forum !== 'undefined' && Forum.getWorldContext) {
            return Forum.getWorldContext({ audience: 'magazine' }) || '';
        }
        return AppState.data.broadcast?.worldSetting || '';
    },

    // 发帖／评论类提示词共用：防剧透规则（'sns' 口径）＋近期动向。两段原文是日语，附一句说明
    _snsRulesBlock() {
        const rule = (typeof Utils !== 'undefined' && Utils.PROMPTS) ? Utils.PROMPTS.infoAccessRule('sns') : '';
        const evt = (typeof Utils !== 'undefined' && Utils.getEventContextPrompt) ? Utils.getEventContextPrompt(5) : '';
        if (!rule && !evt) return '';
        return `${rule}${evt}（以上日文段落是内容约束和参考信息、输出语言仍按下方要求。）\n`;
    },

    // 用户本人发的博（不是 NPC、不是搜索结果）：评论区不能让 AI 替博主回复
    _isUserPost(post) {
        return !!post && !post.npcId && post.source !== 'search' && !post._fromSearch && !!post.accountId;
    },

    // 超话名与帖子话题标签对齐：作品超话名带书名号《》、正文里常写成 #作品名#
    _topicKey(name) {
        return String(name || '').replace(/^《|》$/g, '').trim();
    },
    _postInTopic(p, topic) {
        const ids = p.topicIds || [];
        if (ids.includes(topic.name) || ids.includes(topic.id)) return true;
        const key = this._topicKey(topic.name);
        return !!key && ids.some(t => this._topicKey(t) === key);
    },

    async _maybeSeedWeiboNpcs() {
        const wd = AppState.data.weiboData;
        if (!wd) return;
        // 并发种子保护 —— init / refreshHome / 其他入口可能并发触发
        if (this._seedingNpcs) return;
        // 池非空 → 标记 flag 后跳过
        if ((wd.fanFriends || []).length > 0) {
            wd._seededInitial = true;
            Utils.saveData();
            return;
        }
        // 池空但 flag 已 true → 说明上次种子失败、清掉 flag 让本次重试
        if (wd._seededInitial) wd._seededInitial = false;
        const worldCtx = this._getWorldContext();
        if (!worldCtx) {
            throw new Error(I18n.t('weibo.seed_missing_world', '请先在放送局填写世界观设定'));
        }

        this._seedingNpcs = true;
        try {
            const added = await this._seedWeiboNpcs(8);
            // 一个都没建成：不报成功、不标已完成（下次进来会重试）
            if (!added) throw new Error(I18n.t('weibo.seed_empty', '没能生成中文圈 NPC、请稍后重试'));
            wd._seededInitial = true;
            Utils.saveData();
            const actualCount = (wd.fanFriends || []).length;
            // 种子成功明确反馈、避免用户在「等还是不等」之间反复点刷新
            Utils.showToast(I18n.t('weibo.seed_done', '中文圈 NPC 已准备就绪、{n} 位粉丝入驻').replace('{n}', actualCount), 3500);
            if (this.currentTab === 'home') this.renderHome();
        } finally {
            this._seedingNpcs = false;
        }
    },

    async _seedWeiboNpcs(count = 8) {
        const cp = AppState.data.broadcast?.cpSettings || {};
        const worldCtx = this._getWorldContext();

        const prompt = `请生成 ${count} 个中国微博平台的同人圈用户（NPC）、覆盖以下 7 类（每类至少 1 个、最多 2 个）：

1. fan_writer（同人文手）— 在 lofter / 微博上发同人文
2. fan_artist（同人画手）
3. group_organizer（拼团组织者）— 开周边盲盒拼团
4. daigou（代购）— 日本同人圈周边代购
5. info_station（情报站）— 搬运官方动向 / 周边发售
6. daily_fan（日常粉）— 普通粉丝、话题广泛
7. cp_fan（CP 粉丝）— 安利党

世界观背景：${worldCtx}
${cp.productionName ? `主要作品：《${cp.productionName}》` : ''}
${cp.cpNickname ? `主要 CP（官配）：${cp.cpNickname}` : ''}
${this._snsRulesBlock()}
要求：
- 微博昵称是中文圈常见的样子、彼此风格不同
- handle 格式：拼音 / 英文短词
- bio 一句话（10-30 字）、按这个人的账号类型和性格来写
- contentTags 数组、3-5 个、写这个人具体偏好什么（不只是 CP 名）
- 这些人只看过已公开的剧情和官方信息、简介和偏好里不要出现世界观里尚未公开的设定
- followerCount 粉丝数（fan_writer 1000-50000 / cp_fan 500-30000 / daily_fan 100-5000 / 其他类似）

输出严格 JSON 数组、每个元素：
{
  "name": "昵称",
  "handle": "拼音或英文短词",
  "type": "fan_writer",
  "bio": "简介",
  "contentTags": ["..."],
  "followerCount": 12000
}

【铁律】bio / contentTags 必须使用简体中文。严禁繁体字、严禁日语、严禁英语整句。
只输出 JSON 数组、不要任何其他文字、不要 markdown 代码块标记。`;

        const response = await this._callLLM(prompt);
        const npcs = this._parseNpcsJson(response);
        const wd = AppState.data.weiboData;
        if (!Array.isArray(wd.fanFriends)) wd.fanFriends = [];
        const existingNames = new Set(wd.fanFriends.map(f => f.name));
        let added = 0;
        npcs.forEach(n => {
            const rec = this._buildNpcRecord(n);
            if (!rec || existingNames.has(rec.name)) return;   // 未知 type／重名 → 跳过
            existingNames.add(rec.name);
            wd.fanFriends.push(rec);
            added++;
        });
        Utils.saveData();
        // v2.73.10: 跨模块 P1 — 新 NPC push 后让 lofter 自己补 lofter:{} 子字段（idempotent）
        // 之前 weibo 中途新增 NPC、用户不切回 lofter tab 时、Lofter.init 不重跑 _migrateExistingNpcs、新 NPC 的 articleCount 永远不增、永远成不了合集作者
        if (typeof Lofter !== 'undefined' && Lofter._migrateExistingNpcs) {
            Lofter._migrateExistingNpcs();
        }
        console.log(`[Weibo seed] created ${added} NPCs`);
        return added;
    },

    _NPC_TYPES: ['fan_writer', 'fan_artist', 'group_organizer', 'daigou', 'info_station', 'daily_fan', 'cp_fan'],

    // 模型给的一条账号 → 存档里的 NPC 对象（种子和补号共用）。type 不认识返回 null；字段类型在这里校正
    _buildNpcRecord(n) {
        if (!n || typeof n !== 'object') return null;
        const name = String(n.name || '').trim();
        const type = String(n.type || '').trim();
        if (!name || !this._NPC_TYPES.includes(type)) return null;
        const handle = String(n.handle || '').trim().replace(/^@/, '') || ('user_' + this._uuid().slice(0, 6));
        const tags = Array.isArray(n.contentTags)
            ? n.contentTags.map(t => String(t).trim()).filter(Boolean)
            : String(n.contentTags || '').split(/[、,，\s]+/).map(t => t.trim()).filter(Boolean);
        const fc = parseInt(String(n.followerCount ?? '').replace(/[^\d]/g, ''), 10);
        return {
            id: 'wfan_' + this._uuid(),
            name,
            handle,
            bio: String(n.bio || ''),
            avatarColor: this._randomAccountColor(),
            type,
            contentTags: tags,
            followed: false,
            verified: false,
            followerCount: Number.isFinite(fc) && fc > 0 ? fc : 1000,
            lofterHandle: type === 'fan_writer' ? handle : null,
            writingStyleId: null,
            writingStyle: '',
            officialRole: null,
            officialCharId: null,
            officialCharName: null,
            createdAt: Date.now()
        };
    },

    // v2.211.0 NPC 补充生成——lofter「文手·NPC 管理」的「AI 补充一批」入口调用。
    // 与 _seedWeiboNpcs 独立：种子只在池空时跑一次，本函数随时可调（治「删到剩一两个永久断粮」）；
    // prompt 附现有名单防重名/人设雷同，落库 schema 与种子完全同款。返回实际入驻数。
    async replenishNpcs(count = 4) {
        const wd = AppState.data.weiboData;
        if (!wd) return 0;
        const worldCtx = this._getWorldContext();
        if (!worldCtx) {
            throw new Error(I18n.t('weibo.seed_missing_world', '请先在放送局填写世界观设定'));
        }
        const cp = AppState.data.broadcast?.cpSettings || {};
        if (!Array.isArray(wd.fanFriends)) wd.fanFriends = [];
        const existing = wd.fanFriends.map(f => {
            const tags = Array.isArray(f.contentTags) ? f.contentTags.join('、') : '';
            return `・${f.name}（${f.type}）${f.bio ? '：' + f.bio : ''}${tags ? '｜偏好：' + tags : ''}`;
        }).join('\n') || '（目前圈子是空的）';

        const prompt = `请生成 ${count} 个中国微博平台的同人圈用户（NPC）、作为现有圈子的新面孔补充进来。

类型以下列为主（尽量各 1 个）：
1. fan_writer（同人文手）— 在 lofter / 微博上发同人文
2. fan_artist（同人画手）
3. cp_fan（CP 粉丝）— 安利党
4. info_station（情报站）— 搬运官方动向 / 周边发售

世界观背景：${worldCtx}
${cp.productionName ? `主要作品：《${cp.productionName}》` : ''}
${cp.cpNickname ? `主要 CP（官配）：${cp.cpNickname}` : ''}
${this._snsRulesBlock()}
圈子里已有这些人（新 NPC 严禁与他们重名、人设避免雷同）：
${existing}

要求：
- 微博昵称是中文圈常见的样子、彼此风格不同
- handle 格式：拼音 / 英文短词
- bio 一句话（10-30 字）、按这个人的账号类型和性格来写
- contentTags 数组、3-5 个、写这个人具体偏好什么（不只是 CP 名）
- 这些人只看过已公开的剧情和官方信息、简介和偏好里不要出现世界观里尚未公开的设定
- followerCount 粉丝数（fan_writer 1000-50000 / cp_fan 500-30000 / 其他类似）

输出严格 JSON 数组、每个元素：
{
  "name": "昵称",
  "handle": "拼音或英文短词",
  "type": "fan_writer",
  "bio": "简介",
  "contentTags": ["..."],
  "followerCount": 12000
}

【铁律】bio / contentTags 必须使用简体中文。严禁繁体字、严禁日语、严禁英语整句。
只输出 JSON 数组、不要任何其他文字、不要 markdown 代码块标记。`;

        const response = await this._callLLM(prompt);
        const npcs = this._parseNpcsJson(response);
        const existingNames = new Set(wd.fanFriends.map(f => f.name));
        let added = 0;
        npcs.forEach(n => {
            const rec = this._buildNpcRecord(n);           // LLM 给出未知 type → null 跳过
            if (!rec || existingNames.has(rec.name)) return; // 代码级去重兜底（prompt 之外再挡一层）
            existingNames.add(rec.name);
            wd.fanFriends.push(rec);
            added++;
        });
        Utils.saveData();
        if (typeof Lofter !== 'undefined' && Lofter._migrateExistingNpcs) {
            Lofter._migrateExistingNpcs();
        }
        console.log(`[Weibo replenish] created ${added} NPCs`);
        return added;
    },

    _parseNpcsJson(text) {
        if (!text) return [];
        let s = String(text).trim();
        const m1 = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
        if (m1) s = m1[1].trim();
        // 先找「对象数组」的骨架，避开说明文字里散落的方括号
        const m2 = s.match(/\[\s*\{[\s\S]*\}\s*,?\s*\]/) || s.match(/\[[\s\S]*\]/);
        if (m2) s = m2[0];
        try {
            const arr = JSON.parse(s);
            return Array.isArray(arr) ? arr : [];
        } catch (_) {
            try {
                const arr2 = JSON.parse(s.replace(/,\s*([}\]])/g, '$1'));   // 尾逗号
                return Array.isArray(arr2) ? arr2 : [];
            } catch (err) {
                console.warn('[Weibo] parse NPCs JSON failed', err);
                return [];
            }
        }
    },

    // 委托 Utils.callChatAPI：独立 API 启用时走 override，否则 fallback 到全局 apiConfig
    // 全局 apiConfig 支持 openai / deepseek / google / claude 各种 mode，Utils 内部已处理
    // v2.73.7: options 第 2 参（{ temperature, maxTokens }）真正透传到 Utils.callChatAPI（之前签名只接 1 参、caller 传的 options 被静默丢）
    async _callLLM(prompt, options = null) {
        const override = AppState.data.weiboData?.apiOverride;
        const overrideConfig = (override?.enabled && override.apiKey && override.model)
            ? {
                enabled: true,
                baseUrl: override.baseUrl,
                apiKey: override.apiKey,
                model: override.model
            }
            : null;
        // 中文圈用户温度（设置卡可调）覆盖各路径写死的 temperature、保留 maxTokens；
        // 未设温度（旧数据/没碰过）则保持各路径原行为。独立于 enabled、对全局 API 也生效。
        const userTemp = override?.temperature;
        const finalOptions = (typeof userTemp === 'number')
            ? { ...(options || {}), temperature: userTemp }
            : options;
        return await Utils.callChatAPI(
            [{ role: 'user', content: prompt }],
            null,
            overrideConfig,
            finalOptions
        );
    },

    // ========== Phase 2: NPC 微博生成 ==========
    // 批量模式 helpers 见下方 _pickDiverseNpcs / _buildBatchWeiboPrompt / _parseWeiboBatch / _buildPostFromBlock
    // _generateNpcWeibos 入口在文件后段（搜索 "Phase 2: NPC 池 + 种子播种"）

    _mapNpcTypeToPostType(npcType, isLong) {
        const map = {
            fan_writer: isLong ? 'long' : 'text',
            fan_artist: 'image',
            group_organizer: 'group_buy',
            daigou: 'daigou',
            info_station: 'info',
            daily_fan: 'daily',
            cp_fan: 'text',
            official: 'text'
        };
        return map[npcType] || 'text';
    },

    // ========== 批量生成 helpers（一次 LLM 请求多段返回、仿 twitter._generateNpcTweets 同款模式）==========

    // 多样性挑选：尽量每 type 不重复、最多 count 个
    _pickDiverseNpcs(all, count) {
        if (all.length === 0) return [];
        const byType = new Map();
        all.forEach(npc => {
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

    // 批量 prompt 构造：列出 N 个 NPC + 每个最近 24h 投稿摘要（去重锚点）+ 7 类 typeSpec 分块指令
    _buildBatchWeiboPrompt(npcs, recentPlotSummary = '', merchGate = null) {
        merchGate = merchGate || this._getMerchGate();
        const cp = AppState.data.broadcast?.cpSettings || {};
        const worldCtx = this._getWorldContext();
        const posts = AppState.data.weiboData?.posts || [];

        // 每个 NPC 最近 24h 投稿摘要（去重锚点、仿 twitter line 808-828）
        const RECENT_WINDOW = 24 * 60 * 60 * 1000;
        const nowTs = Date.now();
        const recentMap = new Map();
        posts.forEach(p => {
            if (!p.npcId || !p.content) return;
            if ((nowTs - (p.createdAt || 0)) > RECENT_WINDOW) return;
            const arr = recentMap.get(p.npcId) || [];
            arr.push({ ts: p.createdAt, content: p.content });
            recentMap.set(p.npcId, arr);
        });
        recentMap.forEach((arr, k) => {
            arr.sort((a, b) => b.ts - a.ts);
            recentMap.set(k, arr.slice(0, 3));
        });

        const typeSpec = {
            fan_writer: '同人文手 — 围绕自己的写作和对作品的感受发博、偶尔自宣 lofter 新作（不必每次）。允许短、允许只放一句、允许很丧',
            fan_artist: '同人画手 — 围绕自己的画和创作状态发博。画手的博文会带一张配图、正文按配了图的样子写。允许很短甚至几个字',
            group_organizer: '拼团团长 — 发团务。语气允许疲惫或公事公办、不要永远客客气气',
            daigou: '代购 — 一部分是代购业务、一部分是自己的生活；需要宣传时带作品或角色的超话引用',
            info_station: '同人圈情报搬运站 — 客观陈述、信息密度大、不掺感情。只搬运上面世界观里已经公开的官方信息并说明出处、不编造官方消息',
            daily_fan: '普通粉丝 — 生活和作品混在一起、有时完全跑题、不一定提到 CP 或角色',
            cp_fan: 'CP 粉 — 围绕 CP 发博。允许低浓度阴阳对家 CP（用 CP 名 / 作品名抽象层级、不指向具体真人、不要每条都阴阳）。可以激动但别像营销号'
        };

        // 文手最近 7 天在 lofter 发过的长文：发长博时会挂这篇的链接（_buildPostFromBlock），先告诉模型是哪篇
        const lofterArticles = AppState.data.lofterData?.articles || [];
        const recentLofterTitle = (npc) => {
            if (npc.type !== 'fan_writer') return '';
            const a = lofterArticles
                .filter(x => x.authorNpcId === npc.id && x.type === 'long' && (nowTs - (x.createdAt || 0)) < 7 * 86400_000)
                .sort((x, y) => (y.createdAt || 0) - (x.createdAt || 0))[0];
            return a && a.title ? ` | 最近在 lofter 发的长文：《${a.title}》` : '';
        };

        const npcLines = npcs.map((n, i) => {
            const tag = `[N${i + 1}]`;
            const tags = Array.isArray(n.contentTags) ? n.contentTags : [];
            const head = `${tag} ${n.name} (@${n.handle}) | type=${n.type} | 粉丝 ${n.followerCount || 0} | 简介：${n.bio} | 偏好：${tags.join('、')}${recentLofterTitle(n)}`;
            const recent = recentMap.get(n.id);
            if (!recent || !recent.length) return head;
            const recentLines = recent.map(r => `    └ 最近发过：${r.content.replace(/\n/g, ' ').slice(0, 60)}${r.content.length > 60 ? '…' : ''}`).join('\n');
            return `${head}\n${recentLines}`;
        }).join('\n\n');

        const dedupRule = [...recentMap.values()].some(arr => arr.length > 0) ? `
【不要跟"最近发过"列表里的内容重复】
- 同 NPC 不要再发同样的主题 / CP 节点 / 事件 / 周边、选还没说过的切入点` : '';

        const typeSpecLines = [...new Set(npcs.map(n => n.type))]
            .map(t => `- ${t}: ${typeSpec[t] || typeSpec.daily_fan}`)
            .join('\n');

        // v2.312 画手配图：没启用、或这批没有画手时是 null，下面几处都不加东西
        const img = (typeof CnImage !== 'undefined') ? CnImage.promptParts('weibo', npcs) : null;

        return `你在模拟中国微博平台上同人圈用户的发博行为、要按下方 NPC 列表生成 ${npcs.length} 条微博、每个 NPC 各 1 条、顺序与列表对应。

世界观背景：${worldCtx}
${cp.productionName ? `主要作品：《${cp.productionName}》` : ''}
${cp.cpNickname ? `主要 CP：${cp.cpNickname}` : ''}
${cp.cpCharA && cp.cpCharB ? `CP 双方：${cp.cpCharA} × ${cp.cpCharB}` : ''}
${recentPlotSummary ? `最近剧情：${recentPlotSummary}` : ''}
${this._snsRulesBlock()}
【NPC 列表】
${npcLines}

【按 NPC type 的内容规范】
${typeSpecLines}
${merchGate.promptGateText}

【生态底色 — 中国微博、不是日本推特】
- 半公开广场感：比日本推特更吵、更碎、更快、情绪更外露
- 不是营销号、不是 AI 总结、不是宣传文案、不是官方公告 — 是真实用户随手发
- 每个 NPC 以自己的简介和偏好为基准拉开声线：用语、标点、长短、情绪各不相同、不刻意堆网络用语
- 长度由你按内容自主判断、短帖也是常态、不要每条都长
- 各 NPC 选不同切入点；有新动向时、不同的人可以从各自的角度聊同一件事

【底线】
- 不评判其他粉丝群体 / 不贬低其他作品（cp_fan 允许在 CP 抠糖范围内对家 CP 低浓度阴阳、但不指向具体 NPC 真名 / 不进行人身攻击 / 不要让首页变成撕逼）
- 不主动提及现实政治 / 性别议题
${dedupRule}

【铁律】必须使用简体中文输出。严禁繁体字、严禁日语、严禁英语整句（极少数 ACG 圈通用缩写如 OOC 可保留）。${img ? img.iron : ''}

【转发（少见）】
- 大多数时候整批都没有转发；偶尔某个 NPC 转发一条虚拟原博、加上自己的转发评论
- 转发时在 CONTENT 之前写 TYPE: repost 和 REPOST_ORIGIN（原博主名|原博内容）；有中间转发者时再写 REPOST_CHAIN（最多 2 级、每行一个、最早的在最后）
- 原博主名不要和 NPC 列表里的名字重复；原博内容不编造官方消息

【严格输出格式】对每个 NPC 用 ---WEIBO--- 分隔：
---WEIBO---
TAG: [N1]
CONTENT:
[微博正文、多行均可]
${img ? img.format + '\n' : ''}REPLY_1: [评论者昵称]|[简体中文评论]
REPLY_2: [评论者昵称]|[简体中文评论]
...
---WEIBO---
TAG: [N2]
...

转发的那一块写成：
---WEIBO---
TAG: [Nx]
TYPE: repost
REPOST_ORIGIN: [原博主名]|[原博内容]
REPOST_CHAIN: [//@中间转发者: 评论]
CONTENT:
[我的转发评论]
REPLY_1: [评论者昵称]|[简体中文评论]

【评论区 — 真实评论区不会每条都认真回应博文】
- 评论数跟着博主热度和博文内容走：热门的多、冷门的少、没人理的可以一条都没有（那就不写 REPLY 行）
- 长短拉开、可以叠楼（连续几条相近情绪的短评）、可以跑题
- 不要每条都夸博主、不要每条都喊老师、不要每条都跟主题强相关
- 评论者昵称由你按中文圈风格随机起、不要复用上面 NPC 名
- 不要输出 JSON、不要 markdown 代码块、不要 prefix、不要其他说明文字。${img ? '\n\n' + img.rules : ''}`;
    },

    // 解析 ---WEIBO--- 分隔块、按 TAG 反查 NPC、抽出 CONTENT + REPLY_1/2/3 评论
    _parseWeiboBatch(raw, npcs) {
        if (!raw) return [];
        const blocks = raw.split(/---\s*WEIBO\s*---/i).map(s => s.trim()).filter(Boolean);
        const result = [];
        for (const block of blocks) {
            const tagMatch = block.match(/TAG:\s*\[?N(\d+)\]?/i);
            if (!tagMatch) continue;
            const idx = parseInt(tagMatch[1], 10) - 1;
            const npc = npcs[idx];
            if (!npc) continue;
            // CONTENT 抽到第一个 REPLY_ 之前（或 block 结尾）；转发字段被写在 CONTENT 后面时也截住、不混进正文
            const contentMatch = block.match(/\**CONTENT\**\s*[:：]\**\s*([\s\S]*?)(?=\n\s*\**(?:REPLY_\d|TYPE|REPOST_ORIGIN|REPOST_CHAIN|IMAGE_CHARS|IMAGE_BRIEF|IMAGE_TAGS)\**\s*[:：]|$)/i);
            const content = contentMatch ? contentMatch[1].trim() : '';
            if (!content) continue;

            // v2.72.7: 转发链解析
            // TYPE: repost / normal（默认 normal）
            // REPOST_ORIGIN: 原博主 NAME|原博内容
            // REPOST_CHAIN: 多行、每行 //@中间转发者: 评论（按倒序最早在最后）
            const typeRaw = (block.match(/^\s*\**TYPE\**\s*[:：]\s*\[?(repost|normal)\]?/im) || [])[1]?.toLowerCase(); // v2.73.11: 容忍 LLM 输出 TYPE: [normal] 带方括号
            let repostQuote = null;
            let repostChain = [];
            if (typeRaw === 'repost') {
                // 多行原博：截止到下一个字段或块尾（/m 下的 $ 是行尾、会把多行原博截成第一行，所以用 (?![\s\S])）
                const originMatch = block.match(/^\**REPOST_ORIGIN\**\s*[:：]\s*(.+?)\s*[|｜]([\s\S]+?)(?=\n\s*\**[A-Z_]+\**\s*[:：]|(?![\s\S]))/m);
                if (originMatch) {
                    const author = originMatch[1].trim();
                    const origContent = originMatch[2].trim();
                    if (author && origContent) {
                        repostQuote = { author, content: origContent };
                    }
                }
                // REPOST_CHAIN 多行格式、每行一个 //@xxx:xxx
                const chainMatch = block.match(/^\**REPOST_CHAIN\**\s*[:：]\s*([\s\S]+?)(?=\n\s*\**[A-Z_]+\**\s*[:：]|(?![\s\S]))/m);
                if (chainMatch) {
                    const lines = chainMatch[1].split('\n').map(l => l.trim()).filter(Boolean);
                    const chainRe = /^\/\/@([^:：]+)[:：]\s*(.+)$/;
                    lines.forEach(l => {
                        const cm = l.match(chainRe);
                        if (cm) repostChain.push({ author: cm[1].trim(), content: cm[2].trim() });
                    });
                }
            }
            // TYPE=repost 但原博解析不出来：跳过这一条（不降级成没有原博的「无头」博）
            if (typeRaw === 'repost' && !repostQuote) continue;
            const isRepost = typeRaw === 'repost';

            // REPLY_n: 昵称|内容
            const replies = [];
            const replyRe = /^\s*\**REPLY_\d+\**\s*[:：]\s*(.+?)\s*[|｜]\s*(.+)$/mg;
            let rm;
            while ((rm = replyRe.exec(block)) !== null) {
                const author = rm[1].replace(/\*/g, '').trim();
                const text = rm[2].trim();
                if (!author || !text) continue;
                replies.push({ author, content: text });
            }
            const image = (typeof CnImage !== 'undefined') ? CnImage.imageFor('weibo', npc, block, isRepost) : null;
            result.push({ npc, content, replies, isRepost, repostQuote, repostChain, ...(image ? { image } : {}) });
        }
        return result;
    },

    // 把解析出的块拼成 post 对象（含 inline replies）
    // v2.73.11: 接 batchIdx 第 2 参错开 createdAt（batch 同时生成的 N 条不再共用同一 now、feed 排序更自然）
    _buildPostFromBlock({ npc, content, replies = [], isRepost = false, repostQuote = null, repostChain = [], image = null }, batchIdx = 0) {
        const topicIds = this._extractTopicIds(content);
        const isLong = npc.type === 'fan_writer' && content.length > 150;
        const fc = npc.followerCount || 1000;
        const sources = [
            I18n.t('weibo.source_web', '微博网页版'),
            I18n.t('weibo.source_app', '微博 i.OS 客户端'),
            I18n.t('weibo.source_lite', '微博轻享版')
        ];

        const now = Date.now();
        // 评论用临时 commenter id（不挂到 fanFriends、避免污染 NPC 池）；npcId=null 时详情页 fallback 显示 author 名
        // 评论 likes 字段用于详情页"按热度"排序、likes 越高排越前；按 fc 派生 + 随机扰动
        const postId = 'w_' + this._uuid();
        const postReplies = replies.slice(0, 12).map((r, i) => ({
            id: 'cm_' + this._uuid(),
            author: r.author,
            content: r.content,
            createdAt: now + i * 1000,
            npcId: null,
            likes: Math.floor(Math.random() * Math.max(3, fc * 0.002))
        }));

        // v2.72.7: 转发链 → post.type = 'repost' 优先；否则按 NPC type 映射
        const postType = isRepost ? 'repost' : this._mapNpcTypeToPostType(npc.type, isLong);

        // v2.73.0 lofter 联动：long 类型博文如果 author 在 lofter 有最近 long article、自动关联
        // 实现思路（不增加 LLM prompt 复杂度）：事件触发型反查、找该 NPC 最近 7 天的 lofter long article
        let linkedLofterArticleId = null;
        if (!isRepost && isLong && npc.type === 'fan_writer') {
            const lofterArticles = AppState.data.lofterData?.articles || [];
            const recent = lofterArticles
                .filter(a => a.authorNpcId === npc.id && a.type === 'long' && (Date.now() - (a.createdAt || 0)) < 7 * 86400_000)
                .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))[0];
            if (recent) linkedLofterArticleId = recent.id;
        }

        return {
            id: postId,
            accountId: npc.id,
            npcId: npc.id,
            content,
            images: !isRepost && npc.type === 'fan_artist' ? ['placeholder'] : [],
            ...(image ? { image } : {}),
            type: postType,
            longContent: !isRepost && isLong ? content : null,
            lofterLinkSlug: !isRepost && isLong ? this._genShortSlug() : null,
            linkedLofterArticleId,
            repostId: null,
            repostQuote: isRepost ? repostQuote : null,
            repostChain: isRepost ? repostChain : [],
            topicIds,
            mentionedAccountIds: [],
            replies: postReplies,
            stats: {
                likes: Math.floor(Math.random() * fc * 0.05),
                // 没有评论的博外显也是 0（不再凭空加一个随机数）
                comments: postReplies.length ? postReplies.length + Math.floor(Math.random() * fc * 0.01) : 0,
                reposts: Math.floor(Math.random() * fc * 0.005)
            },
            source: sources[Math.floor(Math.random() * sources.length)],
            isDraft: false,
            createdAt: now - batchIdx * 1500 // v2.73.11: 错开 1.5 秒、避免 batch 同时生成的 N 条 createdAt 相同导致 feed 排序混乱
        };
    },

    // ========== 零 token 推特官推搬运（仿 _maybeBroadcastArticleAsWeibo 杂志路径）==========
    //
    // 触发点：① refreshHome 开头扫描 ② init 时也扫一次
    // 数据流：用户在推特点「转存到放送局」→ broadcast.officialInfo 加一条 category='twitter'
    //         → 微博下次刷新/进入扫描到 → 反查 twitterData 拿 translation → 模板拼接、零 token
    // 也兼容用户在放送局手动新增 type=twitter 的 officialInfo（没 translation 时用原 content）

    _scanForBroadcastTweetTranslations() {
        try {
            const wd = AppState.data.weiboData;
            if (!wd) return;
            const officialInfos = AppState.data.broadcast?.officialInfo || [];
            const tweetInfos = officialInfos.filter(o => o.category === 'twitter');
            if (tweetInfos.length === 0) return;

            const already = new Set(
                (wd.posts || [])
                    .filter(p => p.translatedFromOfficialInfoId)
                    .map(p => p.translatedFromOfficialInfoId)
            );
            const fresh = tweetInfos.filter(o => !already.has(o.id));
            if (fresh.length === 0) return;

            for (const info of fresh) {
                this._maybeBroadcastTweetAsWeibo(info);
            }
        } catch (err) {
            console.warn('[Weibo] scan broadcast tweets failed', err);
        }
    },

    _maybeBroadcastTweetAsWeibo(officialInfo) {
        try {
            const wd = AppState.data.weiboData;
            if (!wd || !officialInfo) return;

            const already = (wd.posts || []).some(p => p.translatedFromOfficialInfoId === officialInfo.id);
            if (already) return;

            const stations = (wd.fanFriends || []).filter(f => f.type === 'info_station');
            if (stations.length === 0) return;
            const npc = stations[Math.floor(Math.random() * stations.length)];

            // 反查 twitter 原 tweet 拿 translation —— 用 content 精确匹配（saveToForum 时整段 push 进 officialInfo.content）
            const tweetsAll = [
                ...(AppState.data.twitterData?.tweets || []),
                ...(AppState.data.twitterData?.npcTweets || [])
            ];
            const sourceTweet = tweetsAll.find(tw => tw.content === officialInfo.content);
            const translation = (sourceTweet?.translation || '').trim();

            const officialNpcs = AppState.data.broadcast?.officialNpcs || [];
            const official = officialNpcs.find(o => o.id === officialInfo.sourceNpcId);
            const officialRole = official?.role || '官方';
            const officialName = official?.name || '';
            const officialHandle = official?.handle ? `@${official.handle}` : '';
            const sourceLabel = officialName
                ? `${officialRole}・${officialName}${officialHandle ? '（' + officialHandle + '）' : ''}`
                : `${officialRole}${officialHandle ? '（' + officialHandle + '）' : ''}`;

            const intros = ['【官推汉化】', '【情报搬运】', '【今日官推】', '【日推速报】'];
            const outros = [
                '* 个人翻译、等官方简中确认',
                '* 个人翻译、有误请指正',
                '* 不代表官方立场、仅供参考',
                '* 仅个人翻译、请支持原推'
            ];
            const intro = intros[Math.floor(Math.random() * intros.length)];
            const outro = outros[Math.floor(Math.random() * outros.length)];

            // 优先用 translation（推特刷到转存路径）；没有则用 content 原文（放送局手动新增路径）
            const body = translation || (officialInfo.content || '').trim();
            if (body.length < 10) return;
            const trimmedBody = body.length > 220 ? body.slice(0, 220) + '...' : body;

            const content = `${intro}\n来自 ${sourceLabel}\n\n${trimmedBody}\n\n${outro}`;

            const fc = npc.followerCount || 1000;
            const post = {
                id: 'w_' + this._uuid(),
                accountId: npc.id,
                npcId: npc.id,
                content,
                images: [],
                type: 'info',
                longContent: null,
                lofterLinkSlug: null,
                repostId: null,
                repostQuote: null,
                topicIds: this._extractTopicIds(content),
                mentionedAccountIds: [],
                translatedFromOfficialInfoId: officialInfo.id,
                translatedFromTweetId: sourceTweet?.id || null,
                translatedSourceModule: 'twitter',
                stats: {
                    likes: Math.floor(Math.random() * fc * 0.08) + 10,
                    comments: Math.floor(Math.random() * fc * 0.02) + 2,
                    reposts: Math.floor(Math.random() * fc * 0.015) + 1
                },
                source: I18n.t('weibo.source_web', '微博网页版'),
                isDraft: false,
                createdAt: Date.now()
            };

            wd.posts.unshift(post);
            Utils.saveData();
            if (this.currentTab === 'home') this.renderHome();
        } catch (err) {
            console.warn('[Weibo] broadcast tweet failed', err);
        }
    },

    // 中文圈情报站杂志专访汉化搬运 —— magazine 点「存入放送局」时触发、零 token 纯模板拼接
    // 触发点选「存入放送局」的合理性：用户已认可翻译质量 + 决定保留 = 该曝光、删除文章不影响已搬运博文
    // 同一篇文章不重复搬运（translatedFromArticleId 去重）；info_station NPC 池空则静默跳过（沉浸感铁律）
    _maybeBroadcastArticleAsWeibo(article, summary) {
        try {
            const wd = AppState.data.weiboData;
            if (!wd || !article || !summary) return;

            // 去重：同一篇文章只搬运一次
            const already = (wd.posts || []).some(p => p.translatedFromArticleId === article.id);
            if (already) return;

            // 找 info_station 类 NPC（中文圈情报站）
            const stations = (wd.fanFriends || []).filter(f => f.type === 'info_station');
            if (stations.length === 0) return;  // 池空、静默跳过

            const npc = stations[Math.floor(Math.random() * stations.length)];

            // 文章类型 → 中文显示名 + 来源描述
            // 键对照 magazine.js 的 _TYPE_LABELS（11 个类型）
            const typeMap = {
                seiyuu:     { label: '声優专访',     source: '杂志声優专访'  },
                staff:      { label: '制作人员专访', source: '杂志制作人员专访' },
                roundtable: { label: '座谈会',       source: '杂志座谈会'    },
                feature:    { label: '角色企划',     source: '杂志角色企划'  },
                column:     { label: '专栏',         source: '杂志专栏'      },
                charatalk:  { label: '角色对谈',     source: '杂志角色对谈'  },
                poll:       { label: '读者投票',     source: '杂志读者投票'  },
                reader:     { label: '读者来信',     source: '杂志读者来信'  },
                chart:      { label: '人物关系图',   source: '杂志人物关系图' },
                roundup:    { label: '月度总结',     source: '杂志月度总结'  },
                recap:      { label: '回顾特集',     source: '杂志回顾特集'  },
            };
            const typeInfo = typeMap[article.type] || { label: '杂志文章', source: '杂志' };

            // 涉及 NPC（从 broadcast.officialNpcs 查）
            const officialNpcs = AppState.data.broadcast?.officialNpcs || [];
            const involvedNames = (article.npcIds || [])
                .map(id => {
                    const n = officialNpcs.find(o => o.id === id);
                    return n ? `${n.role}${n.name ? '・' + n.name : ''}` : '';
                })
                .filter(Boolean)
                .join(' × ');

            // 节选：summary 是已翻译过的中文压缩、首段 100-150 字
            const trimmed = (summary || '').trim();
            const excerpt = trimmed.length > 150 ? trimmed.slice(0, 150) + '...' : trimmed;
            if (excerpt.length < 20) return;  // 太短没意思、跳过

            // 模板池（随机挑、避免每条都一模一样）
            const intros = ['【杂志情报搬运】', '【杂志汉化】', '【日刊速报】', '【杂志专访汉化】'];
            const outros = [
                '* 个人翻译、欢迎指正',
                '* 部分译文整理、原文请支持正版杂志',
                '* 仅个人翻译、不代表官方立场',
                '* 译文摘要、完整版请购买杂志支持作者'
            ];
            const intro = intros[Math.floor(Math.random() * intros.length)];
            const outro = outros[Math.floor(Math.random() * outros.length)];

            const subjectLine = involvedNames ? `· ${involvedNames}\n` : '';
            const themeLine = article.theme ? `· 主题：${article.theme}\n` : '';
            const content = `${intro}${typeInfo.label}：${article.title || ''}\n${subjectLine}${themeLine}\n节选：${excerpt}\n\n来源：${typeInfo.source}\n${outro}`;

            const fc = npc.followerCount || 1000;
            const post = {
                id: 'w_' + this._uuid(),
                accountId: npc.id,
                npcId: npc.id,
                content,
                images: [],
                type: 'info',
                longContent: null,
                lofterLinkSlug: null,
                repostId: null,
                repostQuote: null,
                topicIds: this._extractTopicIds(content),
                mentionedAccountIds: [],
                translatedFromArticleId: article.id,
                translatedSourceModule: 'magazine',
                stats: {
                    likes: Math.floor(Math.random() * fc * 0.08) + 10,
                    comments: Math.floor(Math.random() * fc * 0.02) + 2,
                    reposts: Math.floor(Math.random() * fc * 0.015) + 1
                },
                source: I18n.t('weibo.source_web', '微博网页版'),
                isDraft: false,
                createdAt: Date.now()
            };

            wd.posts.unshift(post);
            Utils.saveData();
            if (this.currentTab === 'home') this.renderHome();
        } catch (err) {
            console.warn('[Weibo] broadcast magazine article failed', err);
        }
    },

    // 自动生成微博 —— 批量模式：单 LLM 请求生成 count 条、---WEIBO--- 分隔块返回
    // 参考 twitter._generateNpcTweets / forum.generateLeakPost 同款模式（一次请求多段返回）
    // 官方账号走用户手动切换发博、不自动生成；推特官推汉化搬运是事件驱动（用户转存到放送局）→ _scanForBroadcastTweetTranslations
    async _generateNpcWeibos(count, recentPlotSummary = '') {
        let all = (AppState.data.weiboData.fanFriends || []).filter(f => f.type !== 'official');
        if (all.length === 0) return [];

        // 周边闸门：官方未发布任何周边时、跳过 group_organizer / daigou 类型 NPC
        // 他们没业务可发、否则会产生"凭空开团 / 凭空代购"的虚假信息
        const merchGate = this._getMerchGate();
        if (!merchGate.hasAnyGoods) {
            all = all.filter(f => f.type !== 'group_organizer' && f.type !== 'daigou');
            if (all.length === 0) return [];
        }

        const picks = this._pickDiverseNpcs(all, count);
        if (picks.length === 0) return [];

        let raw;
        try {
            const prompt = this._buildBatchWeiboPrompt(picks, recentPlotSummary, merchGate);
            raw = await this._callLLM(prompt);
        } catch (err) {
            console.warn('[Weibo batch] LLM failed', err);
            return [];
        }

        const blocks = this._parseWeiboBatch(raw, picks);
        if (blocks.length === 0) {
            console.warn('[Weibo batch] parsed 0 blocks from LLM response');
            return [];
        }

        const posts = blocks.map((b, i) => this._buildPostFromBlock(b, i));
        posts.forEach(p => AppState.data.weiboData.posts.unshift(p));
        Utils.saveData();
        // 要在 renderHome 之前：同步段登记「生成中」，新帖第一眼才不会显示成「点一下重画」
        if (typeof CnImage !== 'undefined') CnImage.generate('weibo', posts);

        if (this.currentTab === 'home') this.renderHome();
        return posts;
    },

    // ========== Phase 2: 互动触发 ==========

    _triggerInteractionsForUserPost(post) {
        const followed = (AppState.data.weiboData.fanFriends || []).filter(f => f.followed);
        if (followed.length === 0) return;

        // 不放回地抽：同一个好友不会在几秒内连着来好几次
        const picks = followed.slice().sort(() => Math.random() - 0.5).slice(0, 3);
        const delays = [800 + Math.random() * 1500, 2500 + Math.random() * 2000, 5000 + Math.random() * 3000];
        picks.forEach((npc, i) => setTimeout(() => this._tickInteraction(post, [npc]), delays[i]));
    },

    async _tickInteraction(post, followedNpcs) {
        if (!followedNpcs.length) return;
        const npc = followedNpcs[Math.floor(Math.random() * followedNpcs.length)];
        const dice = Math.random();
        post.stats = post.stats || { likes: 0, comments: 0, reposts: 0 };

        if (dice < 0.5) {
            post.stats.likes++;
            AppState.data.weiboData.notifications.likes.unshift({
                id: 'lk_' + this._uuid(),
                fromNpcId: npc.id,
                postId: post.id,
                createdAt: Date.now(),
                read: false
            });
        } else if (dice < 0.8) {
            const commentText = await this._generateNpcComment(npc, post).catch(() => null);
            if (commentText) {
                post.stats.comments++;
                AppState.data.weiboData.notifications.comments.unshift({
                    id: 'cm_' + this._uuid(),
                    fromNpcId: npc.id,
                    postId: post.id,
                    content: commentText,
                    likes: Math.floor(Math.random() * 8),
                    createdAt: Date.now(),
                    read: false
                });
            }
        } else if (dice < 0.95) {
            // @ 提及：真的写一条 @ 博主的评论，同时出现在评论区和「@我的」
            const commentText = await this._generateNpcComment(npc, post, { mention: true }).catch(() => null);
            if (commentText) {
                const now = Date.now();
                post.stats.comments++;
                AppState.data.weiboData.notifications.comments.unshift({
                    id: 'cm_' + this._uuid(),
                    fromNpcId: npc.id,
                    postId: post.id,
                    content: commentText,
                    likes: Math.floor(Math.random() * 8),
                    createdAt: now,
                    read: false
                });
                AppState.data.weiboData.notifications.mentions.unshift({
                    id: 'at_' + this._uuid(),
                    fromNpcId: npc.id,
                    postId: post.id,
                    content: commentText,
                    createdAt: now,
                    read: false
                });
            }
        } else {
            const dms = AppState.data.weiboData.notifications.dms = AppState.data.weiboData.notifications.dms || [];
            const existing = dms.find(d => d.npcId === npc.id);
            // 记下是因为哪条微博来私信的，回复时带上那条
            const msg = { from: npc.id, content: I18n.t('weibo.dm_placeholder', '看了你的微博、想聊一下'), createdAt: Date.now(), postId: post.id };
            if (existing) {
                existing.messages.push(msg);
                existing.postId = post.id;
            } else {
                dms.unshift({
                    id: 'dm_' + this._uuid(),
                    npcId: npc.id,
                    postId: post.id,
                    messages: [msg],
                    lastReadAt: 0
                });
            }
        }

        Utils.saveData();
        if (this.currentTab === 'home') this.renderHome();
        if (this.currentTab === 'notif') this.renderNotif();
    },

    // opts.mention：这条评论要 @ 博主
    async _generateNpcComment(npc, post, opts = {}) {
        const wd = AppState.data.weiboData || {};
        const author = this._getPostAuthor(post);
        const authorName = author?.name || '博主';
        const worldCtx = this._getWorldContext();
        const tags = Array.isArray(npc.contentTags) ? npc.contentTags : [];
        const existing = (wd.notifications?.comments || []).filter(c => c.postId === post.id)
            .map(c => String(c.content || '').replace(/\n/g, ' ').slice(0, 30))
            .concat((post.replies || []).map(r => String(r.content || '').replace(/\n/g, ' ').slice(0, 30)))
            .slice(-8);
        const imgBrief = (typeof CnImage !== 'undefined') ? CnImage.briefOf(post) : '';
        const prompt = `你是中国微博用户「${npc.name}」(@${npc.handle})、type=${npc.type || 'daily_fan'}、简介：${npc.bio}${tags.length ? '、偏好：' + tags.join('、') : ''}。

【世界观】
${worldCtx || '（未设定）'}
${(typeof Utils !== 'undefined' && Utils.PROMPTS) ? Utils.PROMPTS.infoAccessRule() : ''}（以上日文段落是内容约束、输出仍用简体中文。）
${this._getMerchGate().promptGateText}

你关注的「${authorName}」发了一条微博：
${String(post.content || '').slice(0, 300)}
${imgBrief ? `【配图】图上画的是：${imgBrief}（可以说到画面，但不编这里没写的细节；不是每条评论都要提图）\n` : (post.images || []).length ? '（这条博带了图、你看得到、但不要描述图里的具体内容）\n' : ''}${existing.length ? '评论区已经有人说了：' + existing.join(' / ') + '\n' : ''}
请以你自己的口吻写一条评论回应这条微博${opts.mention ? '、评论里 @' + authorName : ''}。长短和语气按你的人设和这条博的内容来、不要和已有评论重复。
【铁律】必须使用简体中文输出。严禁繁体字、严禁日语、严禁英语整句。
直接输出评论文字、不要引号、不要 prefix。`;
        const raw = await this._callLLM(prompt, { temperature: 0.9 });
        return this._cleanShortReply(raw, npc.name);
    },

    // 单句回复清洗：去掉成对的外层引号、开头的「名字：」前缀
    _cleanShortReply(raw, name) {
        let t = String(raw || '').trim();
        if (name) {
            const esc = String(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            t = t.replace(new RegExp('^' + esc + '\\s*[:：]\\s*'), '');
        }
        const pairs = [['「', '」'], ['『', '』'], ['“', '”'], ['"', '"'], ["'", "'"]];
        for (const [l, r] of pairs) {
            if (t.length >= 2 && t.startsWith(l) && t.endsWith(r) && t.indexOf(r, l.length) === t.length - r.length) {
                t = t.slice(l.length, t.length - r.length).trim();
                break;
            }
        }
        return t;
    },

    _triggerOfficialReactions(post) {
        const all = AppState.data.weiboData.fanFriends || [];
        const fans = all.filter(f =>
            ['fan_writer', 'cp_fan', 'daily_fan', 'fan_artist'].includes(f.type)
        );
        if (!fans.length) return;
        const reactingFans = fans.filter(() => Math.random() < 0.7);
        reactingFans.forEach((fan, i) => {
            setTimeout(() => this._tickFanReactionToOfficial(post, fan), 500 + i * 800 + Math.random() * 1500);
        });
    },

    _tickFanReactionToOfficial(post, fan) {
        const dice = Math.random();
        post.stats = post.stats || { likes: 0, comments: 0, reposts: 0 };
        if (dice < 0.6) post.stats.likes++;
        else if (dice < 0.9) post.stats.comments++;
        else post.stats.reposts++;
        Utils.saveData();
        if (this.currentTab === 'home') this.renderHome();
    },

    // ========== Phase 3: 超话自动播种 ==========

    _maybeSeedTopics() {
        const wd = AppState.data.weiboData;
        const cp = AppState.data.broadcast?.cpSettings || {};
        const currentPlotId = AppState.data.recentEvents?.[0]?.id || null;

        if ((wd.topics || []).length > 0 && wd._lastTopicSeedPlotId === currentPlotId) return;
        if (!cp.cpCharA && !cp.cpCharB && !cp.productionName) return;

        const newTopics = [];
        let topicsChanged = false; // v2.178.0 修 3-4：改名更新已有条目时也要触发持久化（不止靠 newTopics.length）

        if (cp.productionName) {
            // 按 kind==='production' 找已认领的作品超话（不看 name、避免作品名改变后 includes 匹配不到）
            let existingProd = (wd.topics || []).find(t => t.kind === 'production');
            if (!existingProd) {
                // 惰性兜底：老存档没有 kind 字段的条目、退回旧的 includes 逻辑先认领一次并补上 kind
                existingProd = (wd.topics || []).find(t => t.type === 'production' && t.name.includes(cp.productionName));
                if (existingProd) existingProd.kind = 'production';
            }
            if (existingProd) {
                // 作品名已改变：更新已有条目的 name/desc、而非新建重复超话（旧超话残留 bug 的根因）
                const newName = `《${cp.productionName}》`;
                if (existingProd.name !== newName) {
                    existingProd.name = newName;
                    existingProd.description = `${cp.productionName}同人创作交流`; // v2.73.8: i18n 黑名单
                    topicsChanged = true;
                }
            } else {
                newTopics.push({
                    id: 'tp_' + this._uuid(),
                    name: `《${cp.productionName}》`,
                    type: 'production',
                    kind: 'production',
                    description: `${cp.productionName}同人创作交流`, // v2.73.8: i18n 黑名单 — 不走 I18n.t，避免存进 topic 后喂回 LLM 时混入非简中字符串
                    coverColor: '#ff5544',
                    memberCount: 2000 + Math.floor(Math.random() * 8000),
                    postCount: 0,
                    createdAt: Date.now()
                });
            }
        }
        if (cp.cpNickname || (cp.cpCharA && cp.cpCharB)) {
            const cpName = cp.cpNickname || `${cp.cpCharA}×${cp.cpCharB}`;
            const exists = (wd.topics || []).some(t => t.type === 'cp' && t.name === cpName);
            if (!exists) {
                newTopics.push({
                    id: 'tp_' + this._uuid(),
                    name: cpName,
                    type: 'cp',
                    description: `${cpName} CP 主题讨论`, // v2.73.8: i18n 黑名单
                    coverColor: '#9c27b0',
                    memberCount: 500 + Math.floor(Math.random() * 3000),
                    postCount: 0,
                    createdAt: Date.now()
                });
            }
        }
        [cp.cpCharA, cp.cpCharB].forEach(charName => {
            if (!charName) return;
            const exists = (wd.topics || []).some(t => t.type === 'character' && t.name === charName);
            if (exists) return;
            newTopics.push({
                id: 'tp_' + this._uuid(),
                name: charName,
                type: 'character',
                description: `${charName}角色超话`, // v2.73.8: i18n 黑名单
                coverColor: '#2196f3',
                memberCount: 300 + Math.floor(Math.random() * 1500),
                postCount: 0,
                createdAt: Date.now()
            });
        });

        if (newTopics.length > 0) {
            wd.topics = (wd.topics || []).concat(newTopics);
        }
        if (newTopics.length > 0 || topicsChanged) {
            wd._lastTopicSeedPlotId = currentPlotId;
            Utils.saveData();
            console.log(`[Weibo topics] seeded ${newTopics.length} topics${topicsChanged ? '、更新了改名的作品超话' : ''}`);
        }
    },

    // ========== Phase 3: 热搜动态生成 ==========

    _HOT_TAGS: ['hot', 'new', 'boom'],
    _HOT_TYPES: ['plot', 'cp', 'noise', 'platform'],
    _HOTSEARCH_TTL: 6 * 60 * 60 * 1000,

    // 有新剧情（recentPlotSummary 非空）或距上次生成超过 6 小时才重新生成；榜单为空时也生成
    async _maybeSeedHotsearch(recentPlotSummary = '') {
        // v2.73.10: in-flight guard — 防快速连点刷新触发并发 hotsearch LLM 调用（_refreshing 锁不覆盖 fire-and-forget 的 hotsearch）
        if (this._hotsearchSeeding) return;
        const wd = AppState.data.weiboData;
        if (!wd) return;
        if (!recentPlotSummary && (wd.hotsearch || []).length > 0
            && wd._hotsearchAt && (Date.now() - wd._hotsearchAt) < this._HOTSEARCH_TTL) return;
        const cp = AppState.data.broadcast?.cpSettings || {};
        const hasCP = !!(cp.cpNickname || (cp.cpCharA && cp.cpCharB));
        const worldCtx = this._getWorldContext();
        if (!worldCtx) return;
        this._hotsearchSeeding = true;

        const plotCount = hasCP ? 3 : 4;
        const prompt = `生成 10 条中国微博热搜词、风格仿真：
- 世界观：${worldCtx}
${hasCP ? `- 主要 CP：${cp.cpNickname || `${cp.cpCharA}×${cp.cpCharB}`}\n` : ''}${cp.productionName ? `- 作品：《${cp.productionName}》\n` : ''}${recentPlotSummary ? `- 最近剧情：${recentPlotSummary}\n` : ''}${this._snsRulesBlock()}
要求：
- 每条热搜 6-15 字、像真实热搜词条那样简短（不带 # 号）
- 类型：
  - ${plotCount} 条剧情/作品相关（type='plot'）
${hasCP ? "  - 2 条 CP 相关（type='cp'）\n" : ''}  - 4 条和作品无关的大众话题（type='noise'）
  - 1 条平台推广位（type='platform'）
- 按热度排序、各类型穿插着排、不要按类型分组
- 标签：少数几条标「hot」或「new」、确实在爆的才标「boom」（最多 1 条）、其余 null

输出严格 JSON 数组、每个元素：
{ "title": "热搜词", "type": "plot", "tag": "hot" }

【铁律】title 字段必须使用简体中文。严禁繁体字、严禁日语、严禁英语整句（个别专有名词如品牌名可保留英文）。
只输出 JSON、不要 markdown 代码块标记、不要其他文字。`;

        try {
            const response = await this._callLLM(prompt, { temperature: 0.9, maxTokens: 1500 });
            // 清洗：标题只剥首尾 #（书名号保留）、空标题丢掉；type / tag 走白名单
            const items = this._parseHotsearchJson(response)
                .map(h => ({
                    title: String((h && h.title) || '').replace(/^\s*#+|#+\s*$/g, '').trim(),
                    type: this._HOT_TYPES.includes(h && h.type) ? h.type : 'noise',
                    tag: this._HOT_TAGS.includes(h && h.tag) ? h.tag : null
                }))
                .filter(h => h.title)
                .slice(0, 10);
            if (items.length > 0) {
                AppState.data.weiboData.hotsearch = items.map((h, i) => ({
                    id: 'hot_' + this._uuid(),
                    title: h.title,
                    rank: i + 1,
                    type: h.type,
                    tag: h.tag,
                    topicId: null,
                    createdAt: Date.now()
                }));
                AppState.data.weiboData._hotsearchAt = Date.now();
                Utils.saveData();
                if (this.currentTab === 'discover' && (this._discoverSubTab || 'trend') === 'trend') {
                    this._renderDiscoverContent('trend');
                }
            }
        } catch (err) {
            console.warn('[Weibo hotsearch]', err);
        } finally {
            this._hotsearchSeeding = false;
        }
    },

    _parseHotsearchJson(text) {
        if (!text) return [];
        let s = text.trim();
        const m1 = s.match(/```json\s*([\s\S]*?)```/) || s.match(/```\s*([\s\S]*?)```/);
        if (m1) s = m1[1].trim();
        const m2 = s.match(/\[[\s\S]*\]/);
        if (m2) s = m2[0];
        try {
            const arr = JSON.parse(s);
            return Array.isArray(arr) ? arr : [];
        } catch (err) {
            return [];
        }
    }
};

// ========== WeiboApiSettings 子模块（独立 API 设置）==========

const WeiboApiSettings = {
    PRESETS: {
        deepseek: { url: 'https://api.deepseek.com', hint: '使用 DeepSeek 官方 API。中文场景推荐、价格便宜（v4-flash 量大用 / v4-pro 文笔好）' },
        openai:   { url: 'https://api.openai.com', hint: '使用 OpenAI 官方 API' },
        google:   { url: 'https://generativelanguage.googleapis.com', hint: '使用 Google Gemini API' },
        claude:   { url: 'https://api.anthropic.com', hint: '使用 Claude 官方 API' },
        custom:   { url: '', hint: '任意 OpenAI 兼容厂家：自己填 Base URL（如 硅基流动 https://api.siliconflow.cn、OpenRouter https://openrouter.ai/api/v1、月之暗面 https://api.moonshot.cn/v1），再 Fetch 拉模型' }
    },

    init() {
        const o = AppState.data.weiboData?.apiOverride || {};
        const enabled = document.getElementById('wbApiEnabled');
        const mode = document.getElementById('wbApiMode');
        const url = document.getElementById('wbApiUrl');
        const key = document.getElementById('wbApiKey');
        const model = document.getElementById('wbApiModel');
        const modelSelect = document.getElementById('wbApiModelSelect');
        const temp = document.getElementById('wbApiTemperature');
        const tempVal = document.getElementById('wbApiTempValue');
        const fetchBtn = document.getElementById('wbApiFetchModels');
        const saveBtn = document.getElementById('wbApiSave');
        if (!enabled || !mode || !url || !key || !model || !temp) return;

        enabled.checked = !!o.enabled;
        mode.value = o.mode || 'deepseek';
        url.value = o.baseUrl || this.PRESETS[mode.value].url;
        key.value = o.apiKey || '';
        model.value = o.model || '';

        const t = (typeof o.temperature === 'number') ? o.temperature : 1;
        temp.value = t;
        if (tempVal) tempVal.textContent = parseFloat(t).toFixed(1);
        temp.oninput = () => { if (tempVal) tempVal.textContent = parseFloat(temp.value).toFixed(1); };

        this._showHint(mode.value);

        mode.onchange = () => {
            const presetUrls = Object.values(this.PRESETS).map(p => p.url).filter(Boolean);
            if (mode.value === 'custom') {
                // 自定义：保留用户已填的 URL；若当前正好是某个内置预设地址，清空让用户自己填
                if (presetUrls.includes(url.value.trim())) url.value = '';
            } else {
                url.value = this.PRESETS[mode.value].url;
            }
            model.value = '';
            this._showHint(mode.value);
        };

        // 模型下拉（与全局 API 同款：input + 覆盖的隐藏 select + ▼）
        if (modelSelect) modelSelect.onchange = () => { model.value = modelSelect.value; };

        fetchBtn.onclick = () => this._fetchModels(mode.value, url.value, key.value, model);
        saveBtn.onclick = () => this._save(enabled.checked, mode.value, url.value, key.value, model.value, parseFloat(temp.value));
    },

    _showHint(modeVal) {
        const card = document.getElementById('weiboApiCard');
        if (!card) return;
        const oldHint = card.querySelector('.wb-api-hint');
        if (oldHint) oldHint.remove();
        const hint = document.createElement('p');
        hint.className = 'wb-api-hint';
        hint.style.cssText = 'font-size:11px; color:#999; padding:0 16px 8px; margin:0;';
        hint.textContent = '* ' + (this.PRESETS[modeVal]?.hint || '');
        const card_header = card.querySelector('.card-header');
        if (card_header) card_header.insertAdjacentElement('afterend', hint);
    },

    async _fetchModels(mode, baseUrl, apiKey, modelInput) {
        if (!apiKey) { Utils.showToast(I18n.t('settings.weibo_api_key_required', '请先填写 API Key')); return; }
        const select = document.getElementById('wbApiModelSelect');
        const fetchBtn = document.getElementById('wbApiFetchModels');
        const prevSelected = modelInput.value.trim();
        let url = (baseUrl || '').replace(/\/$/, '');

        if (fetchBtn) { fetchBtn.textContent = '⏳'; fetchBtn.disabled = true; }
        try {
            let models = [];
            if (mode === 'google') {
                const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}`);
                if (!res.ok) throw new Error('HTTP ' + res.status);
                const data = await res.json();
                models = (data.models || []).filter(m => m.name?.includes('gemini')).map(m => m.name.replace('models/', ''));
            } else if (mode === 'claude') {
                models = [
                    'claude-opus-4-5-20251101',
                    'claude-sonnet-4-5-20250929',
                    'claude-sonnet-3-5-20241022',
                    'claude-3-5-sonnet-20240620',
                    'claude-3-haiku-20240307'
                ];
            } else {
                // OpenAI 兼容（含 DeepSeek / 自定义厂家）
                if (!url) { Utils.showToast(I18n.t('settings.weibo_api_url_required', '请先填写 Base URL')); return; }
                const res = await fetch(url + '/v1/models', {
                    headers: { 'Authorization': 'Bearer ' + apiKey }
                });
                if (!res.ok) throw new Error('HTTP ' + res.status);
                const data = await res.json();
                models = (data.data || data.models || []).map(m => m.id || m.name || m);
            }

            if (models.length === 0) {
                Utils.showToast(I18n.t('settings.weibo_api_no_models', '未获取到模型列表'));
                return;
            }

            models.sort();
            this._fillModelSelect(select, modelInput, models, prevSelected);
            Utils.showToast(I18n.t('settings.weibo_api_fetched', '模型已拉取，点 ▼ 选择'));
        } catch (err) {
            console.warn('[WeiboApiSettings] fetch failed', err);
            Utils.showToast(I18n.t('settings.weibo_api_fetch_failed', '获取失败：') + err.message);
        } finally {
            if (fetchBtn) { fetchBtn.textContent = 'Fetch'; fetchBtn.disabled = false; }
        }
    },

    // 填充模型下拉框、回填到 input（与全局 tryFetchModels 同行为）
    _fillModelSelect(select, modelInput, models, prevSelected) {
        if (!select) return;
        select.innerHTML = '';
        models.forEach(m => {
            const opt = document.createElement('option');
            opt.value = m;
            opt.textContent = m;
            select.appendChild(opt);
        });
        select.onchange = () => { modelInput.value = select.value; };
        // 智能恢复之前选中的模型，否则默认第一个
        if (prevSelected && models.includes(prevSelected)) {
            select.value = prevSelected;
        } else {
            select.value = models[0];
            modelInput.value = models[0];
        }
    },

    _save(enabled, mode, baseUrl, apiKey, model, temperature) {
        AppState.data.weiboData.apiOverride = {
            enabled,
            mode,
            baseUrl: baseUrl.trim(),
            apiKey: apiKey.trim(),
            model: model.trim(),
            temperature: (typeof temperature === 'number' && !isNaN(temperature)) ? temperature : 1,
            sharedWithLofter: true
        };
        Utils.saveData();
        Utils.showToast(I18n.t('settings.weibo_api_saved', '中文同人圈 API 已保存'));
    }
};
