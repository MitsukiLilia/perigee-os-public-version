// forum-plot.js — 从 js/forum.js 纯搬运拆出（v2.203.0）。
// 内容零改动；加载顺序：forum.js → generate → npc → goods → plot → tools（见 index.html）。
Object.assign(Forum, {
    // ===== 剧情进展 =====
    showPlotModal() {
        this.editingPlotId = null;
        document.getElementById('plotTitle').value = '';
        document.getElementById('plotContent').value = '';
        document.getElementById('plotModal').classList.add('active');
    },

    addPlotEntry() {
        const title = document.getElementById('plotTitle').value.trim();
        const content = document.getElementById('plotContent').value.trim();
        if (!title || !content) { Utils.showToast(I18n.t('t.forum_title_content_required', '标题和内容不能为空')); return; }

        const data = AppState.data.forumData;
        if (!AppState.data.broadcast.plotProgress) AppState.data.broadcast.plotProgress = [];

        if (this.editingPlotId) {
            // 编辑模式
            const plot = AppState.data.broadcast.plotProgress.find(p => p.id === this.editingPlotId);
            if (plot) {
                plot.title = title;
                plot.content = content;
            }
            this.editingPlotId = null;
            Utils.saveData();
            document.getElementById('plotModal').classList.remove('active');
            this.renderPlotList();
            Utils.showToast(I18n.t('t.forum_plot_updated', '✓ 剧情已更新'));
        } else {
            // 新增模式
            AppState.data.broadcast.plotProgress.push({
                id: Utils.generateId(),
                title: title,
                content: content,
                timestamp: Date.now()
            });

            // 周边预告自动发售：有 pendingRelease=true 的 goods 条目自动升级为发售状态
            const pendingGoods = (AppState.data.broadcast.officialInfo || []).filter(e => e.pendingRelease && e.category === 'goods');
            if (pendingGoods.length > 0) {
                const newPlot = AppState.data.broadcast.plotProgress[AppState.data.broadcast.plotProgress.length - 1];
                pendingGoods.forEach(goods => {
                    // 原「预告 / 受注中」条目保留，pendingRelease 置 false；其 goods.status 不变（历史记录）
                    goods.pendingRelease = false;
                    const releaseEntry = {
                        id: Utils.generateId(),
                        title: `【発売】${goods.title || goods.content.slice(0, 15)} `,
                        content: `${goods.content} \n（正式発売！商品の発送が始まっています。）`,
                        category: 'goods',
                        afterPlotId: newPlot.id,
                        sourceNpcId: goods.sourceNpcId || null,
                        sourceNpcIds: goods.sourceNpcIds || [],
                        timestamp: Date.now() + 1,
                        isGoodsRelease: true
                    };
                    // 结构化周边：発売条目继承原 goods 块，status 设为「贩售中」
                    // sourceGoodsId：关联原条目，让商品图在「预告/受注中 ↔ 発売副本」间同步（见 _generateGoodsImage / _linkedGoodsEntries）
                    if (goods.goods) {
                        releaseEntry.goods = { ...goods.goods, status: '贩售中', sourceGoodsId: goods.id };
                    }
                    AppState.data.broadcast.officialInfo.push(releaseEntry);

                    // 周边正式入市 → 上事件总线（v2.192 B3；source 用 mercari = 点击直达市场）
                    Utils.emitEvent('goods_announced', 'mercari', {
                        title: (releaseEntry.goods && releaseEntry.goods.name) || goods.title || '',
                        summary: '正式発売開始'
                    });
                });
            }

            Utils.saveData();
            Utils.emitEvent('plot_published', 'forum', { title: title, summary: content.slice(0, 80) });

            // メロンブックス商品ステータス連動
            const newPlotId = AppState.data.broadcast.plotProgress[AppState.data.broadcast.plotProgress.length - 1].id;
            if (typeof Melonbooks !== 'undefined' && Melonbooks.onPlotPublished) {
                Melonbooks.onPlotPublished(newPlotId);
            }
            if (typeof Mercari !== 'undefined' && Mercari.onPlotPublished) Mercari.onPlotPublished(newPlotId);
            if (typeof Wandoro !== 'undefined' && Wandoro.onPlotPublished) Wandoro.onPlotPublished(newPlotId);   // v2.129.0 完結前：一话起一轮 ワンドロ（抽到 wandoro.js、缺失则 no-op）

            document.getElementById('plotModal').classList.remove('active');
            this.renderPlotList();
            Utils.showToast(pendingGoods.length > 0
                ? I18n.t('t.forum_plot_added_goods', { n: pendingGoods.length })
                : I18n.t('t.forum_plot_added', '✓ 剧情已添加'));

            // 周边快速入口提示
            this._showGoodsQuickBanner();
            this.checkTimelineBudget();

            // 日本同人圈自动生成 — pixiv 独立开关（fire-and-forget，不阻塞论坛操作）
            if (AppState.data.pixivData?.settings?.autoGenOnNewPlot) {
                const genCount = Math.max(1, Math.min(5, AppState.data.pixivData.settings.autoGenCount || 1));
                setTimeout(async () => {
                    for (let _gi = 0; _gi < genCount; _gi++) {
                        await PixivNovel.autoGenerateNovel().catch(e => console.warn('[AutoGen]', e));
                    }
                }, 300);
            }

            // v2.73.6: 中文同人圈自动生成 — 微博 + lofter 共享 lofter 开关、跟 pixiv 完全解绑
            // 把本次新增剧情的 title + content 传给 weibo 作 recentPlotSummary（之前永远传空串）
            if (typeof Lofter !== 'undefined' && AppState.data.lofterData?.settings?.autoGenOnNewPlot) {
                const plotSummary = `${title} — ${content.slice(0, 120)}`;
                if (typeof Weibo !== 'undefined' && AppState.data.weiboData) {
                    const wbCount = AppState.data.weiboData.autoGenWeiboCount || 4;
                    setTimeout(() => {
                        Weibo._generateNpcWeibos(wbCount, plotSummary).catch(e => console.warn('[Weibo autoGen]', e));
                        Weibo._maybeSeedHotsearch(plotSummary).catch(e => console.warn('[Weibo hotsearch]', e));
                    }, 500);
                }
                const lofCount = Math.max(1, Math.min(5, AppState.data.lofterData.settings.autoGenCount || 2));
                setTimeout(() => Lofter._autoGenerateOnPlot(lofCount, plotSummary).catch(e => console.warn('[Lofter autoGen]', e)), 700);
            }
        }
    },

    editPlotEntry(plotId) {
        const data = AppState.data.forumData;
        const plot = (AppState.data.broadcast.plotProgress || []).find(p => p.id === plotId);
        if (!plot) return;

        this.editingPlotId = plotId;
        document.getElementById('plotTitle').value = plot.title;
        document.getElementById('plotContent').value = plot.content;
        document.getElementById('plotModal').classList.add('active');
    },

    deletePlotEntry(plotId) {
        const data = AppState.data.forumData;
        AppState.data.broadcast.plotProgress = (AppState.data.broadcast.plotProgress || []).filter(p => p.id !== plotId);
        Utils.saveData();
        this.renderPlotList();
    },

    renderPlotList() {
        this._refreshBudgetStrip();
        const container = document.getElementById('plotProgressList');
        if (!container) return;
        const plots = AppState.data.broadcast.plotProgress || [];
        const mergedSummaries = AppState.data.broadcast.mergedSummaries || [];
        const plotSummaries = AppState.data.broadcast.plotSummaries || []; // 兼容旧数据
        const coveredSet = new Set([
            ...mergedSummaries.flatMap(s => s.coveredPlotIds || []),
            ...plotSummaries.flatMap(s => s.coveredIds || [])
        ]);

        if (plots.length === 0) {
            container.innerHTML = `<div class="empty-state"><div class="empty-state-text">${I18n.t('bc.plot_empty')}</div><div class="empty-state-hint">${I18n.t('bc.plot_empty_hint')}</div></div>`;
            return;
        }

        const _esc = s => Utils.escapeHtml(s || '');
        const _ended = !!AppState.data.broadcast.seriesEnded;   // v2.126.0 完結フラグ（ワンドロ ペース切替）
        const _finaleRow = `<div class="plot-finale-row">
            <span class="plot-finale-label">${I18n.t('bc.series_finale', '完結済み')}</span>
            <button class="plot-finale-toggle${_ended ? ' on' : ''}" onclick="Forum.toggleSeriesEnded()" role="switch" aria-checked="${_ended}"><span class="plot-finale-knob"></span></button>
            <span class="plot-finale-hint">${_ended ? I18n.t('bc.series_finale_on_hint', '完結後ペース：ワンドロは時間で進行') : I18n.t('bc.series_finale_off_hint', '完結したらONに（ワンドロが時間ペースに）')}</span>
        </div>`;
        container.innerHTML = _finaleRow + plots.map((p, i) => {
            const preview = _esc(p.content.slice(0, 60));
            const isCovered = coveredSet.has(p.id);
            return `
    <div class="plot-entry${isCovered ? ' plot-entry-covered' : ''}">
                    <div class="plot-entry-header">
                        <span class="plot-entry-num">#${i + 1}</span>
                        ${isCovered ? `<span class="plot-summary-badge">${I18n.t('bc.plot_summarized')}</span>` : ''}
                        <span class="plot-entry-title">${_esc(p.title)}</span>
                        <button class="plot-entry-edit" onclick="event.stopPropagation(); Forum.editPlotEntry('${p.id}')">✎</button>
                        <button class="plot-entry-del" onclick="event.stopPropagation(); Forum.deletePlotEntry('${p.id}')">×</button>
                    </div>
                    <div class="plot-entry-preview">${preview}${p.content.length > 60 ? '...' : ''}</div>
                </div> `;
        }).join('');
    },

    // v2.126.0 完結トグル（放送局）：完結後 ワンドロ を時間ペースに切替（broadcast.seriesEnded）
    toggleSeriesEnded() {
        if (!AppState.data.broadcast) return;
        AppState.data.broadcast.seriesEnded = !AppState.data.broadcast.seriesEnded;
        Utils.saveData();
        this.renderPlotList();
        Utils.showToast(AppState.data.broadcast.seriesEnded
            ? I18n.t('bc.series_finale_set', '✓ 完結済みにしました')
            : I18n.t('bc.series_finale_unset', '✓ 連載中に戻しました'));
    },

    // ===== 合并总结管理 =====

    // v2.136.0: showSummaryModal / closeSummaryModal 已移除——总结管理从弹窗下放为放送局「总结」Tab 的一级内容，
    // 切 tab 即由 Broadcast._initSummaryTab() 重置 _summaryPreviewData 并调用 _renderSummaryModal() 直接渲染。

    // 计算下一期总结将覆盖的范围
    _calcNextSummaryScope(untilPlotId) {
        const data = AppState.data.forumData;
        const plots = AppState.data.broadcast.plotProgress || [];
        const infos = AppState.data.broadcast.officialInfo || [];
        const mergedSummaries = AppState.data.broadcast.mergedSummaries || [];
        const plotSummaries = AppState.data.broadcast.plotSummaries || [];

        const coveredPlotIds = new Set([
            ...mergedSummaries.flatMap(s => s.coveredPlotIds || []),
            ...plotSummaries.flatMap(s => s.coveredIds || [])
        ]);
        const coveredInfoIds = new Set([
            ...mergedSummaries.flatMap(s => s?.coveredInfoIds || []),
            ...(AppState.data.broadcast.officialSummaries || []).flatMap(s => s.coveredIds || [])
        ]);

        // 未总结的剧情列表（按原顺序）
        const uncoveredPlots = plots.filter(p => !coveredPlotIds.has(p.id));

        // 找到目标 plot 的位置（含）
        const targetIdx = uncoveredPlots.findIndex(p => p.id === untilPlotId);
        if (targetIdx < 0) return null;

        const toSummarizePlots = uncoveredPlots.slice(0, targetIdx + 1);
        const toSummarizePlotIds = new Set(toSummarizePlots.map(p => p.id));

        // 关联的官方情报：afterPlotId 在选中剧情中，且未总结
        const relatedInfos = infos.filter(e =>
            !coveredInfoIds.has(e.id) && e.afterPlotId && toSummarizePlotIds.has(e.afterPlotId)
        );
        // afterPlotId 为空 且未总结 且是第一批 → 纳入（方案A）
        const prePlotInfos = (mergedSummaries.length === 0 && plotSummaries.length === 0)
            ? infos.filter(e => !coveredInfoIds.has(e.id) && !e.afterPlotId)
            : [];

        return {
            plots: toSummarizePlots,
            infos: [...prePlotInfos, ...relatedInfos]
        };
    },

    // 动态渲染 modal 内容
    _renderSummaryModal() {
        this._refreshBudgetStrip();
        const data = AppState.data.forumData;
        const mergedSummaries = AppState.data.broadcast.mergedSummaries || [];
        // 旧字段兼容展示
        const legacySummaries = [
            ...(AppState.data.broadcast.plotSummaries || []).map(s => ({ ...s, _legacy: 'plot' })),
            ...(AppState.data.broadcast.officialSummaries || []).map(s => ({ ...s, _legacy: 'official' }))
        ];

        const coveredPlotIds = new Set([
            ...mergedSummaries.flatMap(s => s.coveredPlotIds || []),
            ...(AppState.data.broadcast.plotSummaries || []).flatMap(s => s.coveredIds || [])
        ]);
        const uncoveredPlots = (AppState.data.broadcast.plotProgress || []).filter(p => !coveredPlotIds.has(p.id));

        const _esc = s => this._escapeHtml(s);

        let html = '';

        // ── 已有合并总结列表 ──
        const allSummaries = [...mergedSummaries, ...legacySummaries];
        if (allSummaries.length > 0) {
            allSummaries.forEach((s, i) => {
                const isLegacy = !!s._legacy;
                const titleList = (s.titleIndex || []).map(t => _esc(t)).join('、') ||
                    I18n.t('forum.summary_range_count', { n: (s.coveredPlotIds || s.coveredIds || []).length });
                const preview = _esc(s.content.slice(0, 60)) + (s.content.length > 60 ? '…' : '');
                const periodLabel = I18n.t('forum.summary_period_num', { n: i + 1 });
                const label = isLegacy
                    ? `${I18n.t('forum.summary_legacy_prefix', { kind: s._legacy === 'plot' ? I18n.t('forum.summary_legacy_plot', '剧情') : I18n.t('forum.summary_legacy_official', '情报') })} ${periodLabel}`
                    : periodLabel;
                html += `
                <div class="summary-list-item">
                    <div class="summary-list-header">
                        <span class="summary-list-label">${label}</span>
                        <span class="summary-list-range">${titleList}</span>
                        <div style="display:flex;gap:6px;flex-shrink:0;">
                            <button class="glass-btn small" onclick="Forum._toggleSummaryEdit('${s.id}')">${I18n.t('forum.summary_edit', '编辑')}</button>
                            <button class="glass-btn small danger" onclick="Forum._deleteSummaryItem('${s.id}','${s._legacy || ''}')">${I18n.t('forum.summary_delete', '删除')}</button>
                        </div>
                    </div>
                    <div id="summaryPreview_${s.id}" class="summary-list-preview">${preview}</div>
                    <div id="summaryEditArea_${s.id}" style="display:none; margin-top:6px;">
                        <textarea rows="6" id="summaryEditTA_${s.id}" style="width:100%;box-sizing:border-box;font-size:13px;resize:vertical;">${_esc(s.content)}</textarea>
                        <button class="glass-btn primary" style="width:100%;margin-top:6px;" onclick="Forum._saveSummaryItem('${s.id}','${s._legacy || ''}')">${I18n.t('forum.summary_save_changes', '保存修改')}</button>
                    </div>
                </div>`;
            });
            if (uncoveredPlots.length > 0) {
                html += `<div style="margin:12px 0 8px;border-top:1px solid var(--border-color);padding-top:10px;font-size:12px;color:var(--text-secondary);">${I18n.t('forum.summary_continue_next', '继续总结下一批：')}</div>`;
            }
        }

        // ── 生成新总结区 ──
        if (uncoveredPlots.length > 0 && !this._summaryPreviewData) {
            // 下拉选择"总结到哪集"
            const optHtml = uncoveredPlots.map(p =>
                `<option value="${p.id}">${_esc(p.title)}</option>`
            ).join('');
            html += `
            <div>
                <div style="display:flex;align-items:center;gap:8px;margin-bottom:8px;flex-wrap:wrap;">
                    <span style="font-size:14px;white-space:nowrap;">${I18n.t('forum.summary_until_label', '总结到')}</span>
                    <select id="summaryUntilSelect" style="flex:1;min-width:120px;" onchange="Forum._previewSummaryScope()">
                        ${optHtml}
                    </select>
                </div>
                <div id="summaryScopeHint" style="font-size:12px;color:var(--text-secondary);margin-bottom:10px;"></div>
                <button id="summaryGenerateBtn" class="glass-btn primary" style="width:100%;display:inline-flex;align-items:center;justify-content:center;gap:6px;" onclick="Forum.doGenerateSummary()"><svg style="width:16px;height:16px;flex-shrink:0;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.9 5.8a2 2 0 0 0 1.3 1.3L21 12l-5.8 1.9a2 2 0 0 0-1.3 1.3L12 21l-1.9-5.8a2 2 0 0 0-1.3-1.3L3 12l5.8-1.9a2 2 0 0 0 1.3-1.3z"/></svg><span class="fch-svg-label">${I18n.t('forum.summary_gen_btn', { n: allSummaries.length + 1 })}</span></button>
            </div>`;
        } else if (uncoveredPlots.length === 0 && allSummaries.length > 0 && !this._summaryPreviewData) {
            html += `<p style="font-size:13px;color:var(--text-secondary);margin-top:8px;">${I18n.t('forum.summary_all_done', '✅ 所有剧情已总结完毕。')}</p>`;
        } else if ((AppState.data.broadcast.plotProgress || []).length === 0 && !this._summaryPreviewData) {
            html += `<p style="font-size:13px;color:var(--text-secondary);">${I18n.t('forum.summary_no_plot', '暂无剧情可总结。')}</p>`;
        }

        // ── AI生成预览区（待确认）──
        if (this._summaryPreviewData) {
            const pd = this._summaryPreviewData;
            const rangeHint = [
                pd.plotTitles.length ? I18n.t('forum.summary_plot_titles', { titles: pd.plotTitles.map(t => _esc(t)).join('、') }) : '',
                pd.infoTitles.length ? I18n.t('forum.summary_info_count', { n: pd.infoTitles.length }) : ''
            ].filter(Boolean).join('；');
            html += `
            <div style="border-top:1px solid var(--border-color);padding-top:12px;margin-top:4px;">
                <div style="font-size:13px;color:var(--text-secondary);margin-bottom:4px;">${I18n.t('forum.summary_preview_hint', { n: allSummaries.length + 1 })}</div>
                <div style="font-size:12px;color:var(--text-secondary);margin-bottom:6px;">${rangeHint}</div>
                <textarea id="summaryPreviewContent" rows="8" style="width:100%;box-sizing:border-box;resize:vertical;font-size:13px;">${_esc(pd.content)}</textarea>
                <div style="display:flex;gap:8px;margin-top:8px;">
                    <button class="glass-btn" style="flex:1;" onclick="Forum.reGenerateSummary()">${I18n.t('forum.summary_regenerate', '重新生成')}</button>
                    <button class="glass-btn primary" style="flex:1;" onclick="Forum.confirmSaveSummary()">${I18n.t('forum.summary_confirm_save', '确认保存')}</button>
                </div>
            </div>`;
        }

        document.getElementById('summaryModalBody').innerHTML = html;

        // 初始化 scope hint
        if (uncoveredPlots.length > 0 && !this._summaryPreviewData) {
            this._previewSummaryScope();
        }
    },

    // 预览选中"总结到X集"时会覆盖哪些内容
    _previewSummaryScope() {
        const sel = document.getElementById('summaryUntilSelect');
        const hintEl = document.getElementById('summaryScopeHint');
        if (!sel || !hintEl) return;
        const scope = this._calcNextSummaryScope(sel.value);
        if (!scope) { hintEl.textContent = ''; return; }
        const parts = [I18n.t('forum.summary_plots_n', { n: scope.plots.length })];
        if (scope.infos.length > 0) parts.push(I18n.t('forum.summary_infos_n', { n: scope.infos.length }));
        hintEl.textContent = I18n.t('forum.summary_scope_hint', { parts: parts.join(' + ') });
    },

    // 手动：选范围 → 生成 → 预览 → 用户确认保存。与自动总结共用锁 timelineSummary
    async doGenerateSummary() {
        const sel = document.getElementById('summaryUntilSelect');
        if (!sel) return;
        const untilPlotId = sel.value;
        const scope = this._calcNextSummaryScope(untilPlotId);
        if (!scope || scope.plots.length === 0) { Utils.showToast(I18n.t('t.forum_select_summary_scope', '请选择总结范围')); return; }

        const btn = document.getElementById('summaryGenerateBtn');
        await Utils.withLock('timelineSummary', async () => {
            if (btn) { const _sumLbl = btn.querySelector('.fch-svg-label'); if (_sumLbl) _sumLbl.textContent = I18n.t('forum.summary_generating', '生成中...'); else btn.textContent = I18n.t('forum.summary_generating', '生成中...'); btn.disabled = true; }
            try {
                this._summaryPreviewData = await this._generateSummaryForScope(scope);
                this._renderSummaryModal();
            } catch (e) {
                Utils.showToast(I18n.t('t.forum_gen_failed', '生成失败：') + e.message);
                console.error('[Summary Gen Error]', e);
            } finally {
                // 兜底恢复按钮：成功时 _renderSummaryModal 会重建按钮、这里操作旧引用无害；万一渲染抛异常也保证不卡死在「生成中」
                if (btn) { const _sumErrLbl = btn.querySelector('.fch-svg-label'); if (_sumErrLbl) _sumErrLbl.textContent = I18n.t('forum.summary_gen_default_btn', 'AI 生成总结'); else btn.textContent = I18n.t('forum.summary_gen_default_btn', 'AI 生成总结'); btn.disabled = false; }
            }
        }, () => Utils.showToast(I18n.t('t.summary_busy', '正在生成总结，请稍候')));
    },

    // 一期总结的生成（手动预览 / 自动保存共用）：返回待保存数据，失败抛错
    // v2.281：已是总结格式（summaryForm）且范围内没有附带情报的集不送模型，原样搬进这一期；没有要送的就不调用
    async _generateSummaryForScope(scope) {
        // 基础世界观（不调用 getWorldContext 避免泄露全量内容）
        let baseContext = '';
        if (AppState.data.broadcast.worldSetting) baseContext += `【世界观设定】\n${AppState.data.broadcast.worldSetting}\n\n`;
        const _sumWbIds = Utils.getActiveWorldBookIds();
        _sumWbIds.forEach(wbId => {
            const book = (AppState.data.worldBooks || []).find(b => b.id === wbId);
            if (book && book.entries) {
                baseContext += `【世界书「${book.name}」】\n`;
                book.entries.filter(e => e.enabled !== false).forEach(e => { baseContext += `[${e.title}] ${e.content}\n`; });
                baseContext += '\n';
            }
        });

        // 构建待总结内容（剧情 + 关联情报交织）
        let contentToSummarize = '';
        const plotTitles = [];
        const infoTitles = [];
        const infosByPlot = {};
        scope.infos.forEach(e => {
            const key = e.afterPlotId || '__pre__';
            if (!infosByPlot[key]) infosByPlot[key] = [];
            infosByPlot[key].push(e);
        });

        // 剧情开始前的情报
        if (infosByPlot['__pre__']) {
            contentToSummarize += `── 剧情开始前的官方情报 ──\n`;
            infosByPlot['__pre__'].forEach(e => {
                const cat = OFFICIAL_CATEGORIES[e.category] || { label: e.category };
                const title = e.title || e.content.slice(0, 20);
                contentToSummarize += `[${cat.labelJa || cat.label}]《${title}》\n${e.content}\n\n`;
                infoTitles.push(title);
            });
        }

        // 每集去向：总结格式且无附带情报 → 原样搬；其余送模型
        const hasSummaryForm = scope.plots.some(p => p.summaryForm);
        const plan = scope.plots.map(p => ({ plot: p, verbatim: !!p.summaryForm && !infosByPlot[p.id] }));

        // 剧情条目 + 其后情报（原样搬的集不进模型输入）
        plan.forEach(({ plot: p, verbatim }) => {
            plotTitles.push(p.title);
            if (verbatim) return;
            if (p.summaryForm) contentToSummarize += `（下面这一集已经是总结格式：它的各行保持原样，只把其后发布的官方情报写进梗概的末尾。）\n`;
            contentToSummarize += `【${p.title}】\n${p.content}\n\n`;
            if (infosByPlot[p.id]) {
                infosByPlot[p.id].forEach(e => {
                    const cat = OFFICIAL_CATEGORIES[e.category] || { label: e.category };
                    const title = e.title || e.content.slice(0, 20);
                    contentToSummarize += `  ↳ [${cat.labelJa || cat.label}]《${title}》（${p.title}后发布）\n${e.content}\n\n`;
                    infoTitles.push(title);
                });
            }
        });

        let output = null;
        const needModel = !!infosByPlot['__pre__'] || plan.some(x => !x.verbatim);
        if (needModel) {
            // v2.281 长剧情总结：按集成块（标题锚点→一句话→梗概→名场面・名台词→关键词），篇幅跟原文走，台词逐字保留原语言。
            // 下游（world-context.js）按 titleIndex 把 content 切成一集一块（TimelineSummary.parseEpisodeBlocks）。
            const systemPrompt = `你是一个动漫/游戏剧情整理助手。请将用户提供的各集剧情与官方情报，按集整理成一期阶段性总结。
这份总结之后会代替原文，成为粉丝讨论这部作品时唯一能查到的早期记录。原文里日后会被人重新提起的东西，要在这里留得住。

【格式】
- 按时间顺序逐集书写。每集以该剧情条目的原始标题单独一行开头，写作「【原始标题】」，标题一字不改，确保能准确知道每段剧情发生在哪一话
- 标题下一行写「一句话：」，用三四十字说清这一集是什么
- 一句话之后写一段梗概；梗概之后另起行列出该集的名场面・名台词，每条一行，写作：・名场面・名台词：一句话交代当时的画面与情境 —— 「原话」
  只有画面、没有特定台词的，写到画面为止
- 每集的最后一行写「关键词：」，词与词之间用「／」隔开
- 该集之后发布的官方情报（周边/访谈/活动等），以"〜之后发布了〜"的形式写进该集梗概的末尾；剧情开始前的官方情报写在第一集之前，单独一段
- 纯文本，不使用 Markdown 标记

【梗概】
- 使用简洁流畅的中文
- 篇幅跟着该集原文走：原文只有几百字的，两三句交代清楚即可；原文是数千字的长篇，写200〜400字
- 写结果和转折，不逐步复述过程：打斗、破解、筹备这类戏，写清用了什么、结果如何就够
- 写清这一集发生了什么、谁与谁的关系有了什么变化、局势转向了哪里
- 以下几类细节，即使在当集只是顺带一笔，也要写出它具体的名字或数目，不要概括成一类东西：
  · 有名有姓的配角及其身份
  · 有名字的物品、食物、地点、招式
  · 角色之间的约定、暗号、信物
  · 具体的数字与年份
  · 当集没有了结的事：被发现却没处理的把柄、被看见却没说破的事、留下的疑问
- 梗概里转述对话或心理时不加引号，不替角色编台词；专有名称照常书写

【名场面・名台词】
- 用观众的眼光挑：这部作品播到很后面时，看过的人回想起这一集，还会拿出来说、拿出来引用、反复回味的是哪一幕、哪一句
- 值得挑的通常是：角色露出平时不示人的一面、或两人的关系从此不同的那一刻；一句话就立住人物、让人记到最后的台词；情绪或局势在这里到顶的画面；紧张当中忽然让人笑出来的一幕
- 设定讲解、战术步骤再复杂，也不算名场面
- 每集0〜3条，挑哪些由你判断。平淡的过渡集一条不写是正常的，不要为了凑数把普通对话算进来
- 台词必须从原文逐字照抄：原文是什么语言就保留什么语言，不翻译、不润色、不改标点
- 一条只引最要紧的一两句；长段台词截取其中最核心的句子，不整段搬
- 原文里被叙述隔开的两句话，写成「前一句」「后一句」并列，不拼成一句，不补原文没有的字

【关键词】
- 列这一集特有的东西：有名有姓的配角、物品、食物、地点、招式、暗号
- 这一集之后发布的官方情报，把它的名称也列进来：周边名、活动名、访谈或节目的名称与出场的人
- 每个词取原文里最核心的短名称，不带修饰语
- 日本观众会用的日语写法与原文不同时，在后面用全角括号附上，写作：原文写法（日语写法）；假名和汉字两种写法都常见的，括号里用顿号并列；两边字形完全相同的不加括号
- 前面的集已经列过、这一集只是顺带提到的，不重复列
- 几乎每集都出场的主要角色不列
- 每集3〜8个

【时态与结尾】
- 【极重要】全文必须使用过去式，明确表达所有事件均已发生（"已播出""已公开""发布了"等），严禁使用"将播出""预计""期待"等未来语气描述已发生的事件
- 【极重要】总结结尾必须单独一行写：「截至本总结，最新已发生的剧情节点为：[最后一个剧情条目的原始标题]」，让读者清楚知道当前时间线进度
- 只输出总结正文，不要有额外标题或说明`;

            const partNote = hasSummaryForm ? '以下只是这一期中需要整理的几集，其余各集已另行处理；每集仍按格式单独成块，标题一字不改。\n\n' : '';
            const messages = [{ role: 'user', content: `${baseContext}请将以下剧情进展与官方情报整合成综合总结：\n\n${partNote}${contentToSummarize}` }];
            output = await Utils.callChatAPI(messages, systemPrompt);
        }

        // 拼装：范围内没有总结格式的集 → 模型输出原样；否则按集顺序拼回、进度行本地写
        const assembled = TimelineSummary.assembleSummary({
            episodes: plan.map(({ plot, verbatim }) => ({ title: plot.title, content: plot.content, verbatim })),
            output,
            hasSummaryForm
        });
        if (!assembled.ok) throw new Error(I18n.t('t.summary_split_failed', '模型输出没能按集切开，这期没有保存'));

        return {
            content: assembled.content,
            coveredPlotIds: scope.plots.map(p => p.id),
            coveredInfoIds: scope.infos.map(e => e.id),
            titleIndex: plotTitles,
            plotTitles,
            infoTitles
        };
    },

    // 落盘一期总结（手动确认 / 自动共用）；之后按设置 fire-and-forget 出杂志特集
    _saveSummaryRecord(pd, content) {
        if (!AppState.data.broadcast.mergedSummaries) AppState.data.broadcast.mergedSummaries = [];
        const summary = {
            id: Utils.generateId(),
            createdAt: Date.now(),
            coveredPlotIds: pd.coveredPlotIds,
            coveredInfoIds: pd.coveredInfoIds,
            titleIndex: pd.titleIndex,
            content
        };
        AppState.data.broadcast.mergedSummaries.push(summary);
        const periodNo = AppState.data.broadcast.mergedSummaries.length;
        // 回落到阈值内 → 清「已提醒」，下次越线再提醒
        const bc = AppState.data.broadcast;
        if (bc.summaryConfig && bc.summaryConfig.reminded
            && TimelineSummary.timelineStats(bc).uncovered <= TimelineSummary.getConfig(bc).threshold) bc.summaryConfig.reminded = false;
        Utils.saveData();
        if (TimelineSummary.getConfig(AppState.data.broadcast).magazine
            && typeof Magazine !== 'undefined' && Magazine.generateRecapFromSummary) {
            Magazine.generateRecapFromSummary(summary, { periodNo }).catch(e => console.error('[Recap]', e));
        }
        return summary;
    },

    confirmSaveSummary() {
        if (!this._summaryPreviewData) return;
        const content = document.getElementById('summaryPreviewContent').value.trim();
        if (!content) { Utils.showToast(I18n.t('t.forum_summary_content_required', '总结内容不能为空')); return; }

        this._saveSummaryRecord(this._summaryPreviewData, content);
        this._summaryPreviewData = null;
        this.renderPlotList();
        this._renderSummaryModal();
        Utils.showToast(I18n.t('t.forum_summary_saved', '✓ 综合总结已保存'));
    },

    // ===== v2.281 时间线预算：超阈值提醒 / 自动总结 =====
    // 新增剧情/情报后调用。未超：清「已提醒」；超了：自动开且未总结集数 > keepRecent → 自动总结，否则每次越线提醒一次
    checkTimelineBudget() {
        const bc = AppState.data.broadcast;
        if (!bc || typeof TimelineSummary === 'undefined') return;
        const cfg = TimelineSummary.getConfig(bc);
        const st = TimelineSummary.timelineStats(bc);
        if (st.uncovered <= cfg.threshold) {
            if (bc.summaryConfig && bc.summaryConfig.reminded) { bc.summaryConfig.reminded = false; Utils.saveData(); }
            return;
        }
        const uncovered = this._uncoveredPlotsForBudget();
        const canAuto = cfg.auto && uncovered.length > cfg.keepRecent
            && !this._summaryPreviewData && !Utils.isLocked('timelineSummary');
        if (canAuto) {
            const until = uncovered[uncovered.length - cfg.keepRecent - 1];
            this._autoSummarize(until.id);
            return;
        }
        this._remindTimelineBudget(st, cfg);
    },

    // 放送局 token 细条（broadcast 数据变动后的渲染入口顺手刷新）
    _refreshBudgetStrip() {
        if (typeof Broadcast !== 'undefined' && Broadcast.refreshTokenStrip) Broadcast.refreshTokenStrip();
    },

    _uncoveredPlotsForBudget() {
        const bc = AppState.data.broadcast;
        const covered = new Set([
            ...(bc.mergedSummaries || []).flatMap(s => (s && s.coveredPlotIds) || []),
            ...(bc.plotSummaries || []).flatMap(s => (s && s.coveredIds) || [])
        ]);
        return (bc.plotProgress || []).filter(p => !covered.has(p.id));
    },

    // 同一次越线只提醒一次（标记存 broadcast.summaryConfig.reminded，回落到阈值内时清掉）
    _remindTimelineBudget(st, cfg) {
        const bc = AppState.data.broadcast;
        if (!bc.summaryConfig) bc.summaryConfig = {};
        if (bc.summaryConfig.reminded) return;
        bc.summaryConfig.reminded = true;
        Utils.saveData();

        const existing = document.getElementById('summaryBudgetBanner');
        if (existing) existing.remove();
        const k = n => (typeof Broadcast !== 'undefined' && Broadcast._fmtK) ? Broadcast._fmtK(n) : String(n);
        const banner = document.createElement('div');
        banner.id = 'summaryBudgetBanner';
        banner.className = 'goods-quick-banner summary-budget-banner';
        banner.innerHTML = `
<span class="goods-quick-text" style="display:inline-flex;align-items:center;gap:6px;"><svg style="width:14px;height:14px;flex-shrink:0;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>${Utils.escapeHtml(I18n.t('bc.budget_remind_text', { total: k(st.uncovered), threshold: k(cfg.threshold) }))}</span>
<button class="glass-btn goods-quick-btn" onclick="Forum._goToSummaryTab()">${I18n.t('bc.budget_remind_btn', '去总结')}</button>
<button class="goods-quick-close" onclick="document.getElementById('summaryBudgetBanner').remove()">×</button>`;
        document.body.appendChild(banner);
        requestAnimationFrame(() => banner.classList.add('show'));
        setTimeout(() => {
            banner.classList.remove('show');
            setTimeout(() => banner.remove(), 300);
        }, 10000);
    },

    _goToSummaryTab() {
        const b = document.getElementById('summaryBudgetBanner');
        if (b) b.remove();
        if (AppState.currentScreen !== 'broadcast' && typeof Navigation !== 'undefined') Navigation.goTo('broadcast');
        if (typeof Broadcast !== 'undefined') Broadcast.switchTab('summary');
    },

    // 自动：范围 = 未总结的集减去最新 keepRecent 集；一次调用、不预览直接保存、失败只提示不重试
    async _autoSummarize(untilPlotId) {
        await Utils.withLock('timelineSummary', async () => {
            if (this._summaryPreviewData) return;
            const scope = this._calcNextSummaryScope(untilPlotId);
            if (!scope || !scope.plots.length) return;
            Utils.showToast(I18n.t('t.summary_auto_start', { n: scope.plots.length }));
            try {
                const pd = await this._generateSummaryForScope(scope);
                // 生成期间用户可能手动保存了重叠范围：已被覆盖就丢弃
                const stillOpen = new Set(this._uncoveredPlotsForBudget().map(p => p.id));
                if (!pd.coveredPlotIds.every(id => stillOpen.has(id))) return;
                this._saveSummaryRecord(pd, pd.content);
                this.renderPlotList();
                if (typeof Broadcast !== 'undefined' && Broadcast.currentTab === 'summary' && Broadcast._initSummaryTab) Broadcast._initSummaryTab();
                Utils.showToast(I18n.t('t.summary_auto_saved', { n: pd.coveredPlotIds.length }));
            } catch (e) {
                console.error('[Auto Summary Error]', e);
                Utils.showToast(I18n.t('t.summary_auto_failed', '自动总结失败：') + e.message, 6000);
            }
        });
    },

    reGenerateSummary() {
        this._summaryPreviewData = null;
        this._renderSummaryModal();
    },

    _toggleSummaryEdit(summaryId) {
        const editArea = document.getElementById(`summaryEditArea_${summaryId}`);
        const preview = document.getElementById(`summaryPreview_${summaryId}`);
        if (!editArea) return;
        const isHidden = editArea.style.display === 'none';
        editArea.style.display = isHidden ? 'block' : 'none';
        if (preview) preview.style.display = isHidden ? 'none' : 'block';
    },

    _saveSummaryItem(summaryId, legacy) {
        const ta = document.getElementById(`summaryEditTA_${summaryId}`);
        if (!ta) return;
        const content = ta.value.trim();
        if (!content) { Utils.showToast(I18n.t('t.forum_summary_content_required', '总结内容不能为空')); return; }

        const data = AppState.data.forumData;
        let list;
        if (legacy === 'plot') list = AppState.data.broadcast.plotSummaries || [];
        else if (legacy === 'official') list = AppState.data.broadcast.officialSummaries || [];
        else list = AppState.data.broadcast.mergedSummaries || [];

        const item = list.find(s => s.id === summaryId);
        if (!item) return;
        item.content = content;
        Utils.saveData();
        this._renderSummaryModal();
        Utils.showToast(I18n.t('t.forum_summary_updated', '✓ 总结已更新'));
    },

    _deleteSummaryItem(summaryId, legacy) {
        if (!confirm(I18n.t('forum.confirm_delete_summary', '确定删除这期总结？原始条目不会丢失，但将恢复为未总结状态。'))) return;
        const data = AppState.data.forumData;
        if (legacy === 'plot') {
            AppState.data.broadcast.plotSummaries = (AppState.data.broadcast.plotSummaries || []).filter(s => s.id !== summaryId);
        } else if (legacy === 'official') {
            AppState.data.broadcast.officialSummaries = (AppState.data.broadcast.officialSummaries || []).filter(s => s.id !== summaryId);
        } else {
            AppState.data.broadcast.mergedSummaries = (AppState.data.broadcast.mergedSummaries || []).filter(s => s.id !== summaryId);
        }
        Utils.saveData();
        this.renderPlotList();
        this._renderSummaryModal();
        Utils.showToast(I18n.t('t.forum_summary_deleted', '✓ 总结已删除'));
    },

    // ===== 剧情草稿箱 =====
    showPlotImportModal() {
        document.getElementById('plotImportModal').classList.add('active');
        document.getElementById('plotImportFileInput').value = '';
        document.getElementById('plotImportPreview').innerHTML = '';
    },

    closePlotImportModal() {
        document.getElementById('plotImportModal').classList.remove('active');
    },

    handlePlotFileUpload(file) {
        if (!file) return;
        const reader = new FileReader();
        reader.onload = async (e) => {
            let rawText = e.target.result;
            // Try to detect and handle encoding issues
            if (rawText.includes('\ufffd') || rawText.includes('\u0000')) {
                // Likely wrong encoding, try Shift-JIS
                try {
                    const buffer = await file.arrayBuffer();
                    const decoder = new TextDecoder('shift-jis');
                    rawText = decoder.decode(buffer);
                } catch (err) {
                    console.warn('[PlotImport] Encoding fallback failed:', err);
                }
            }

            // Check if it's JSON
            try {
                const jsonData = JSON.parse(rawText);
                if (Array.isArray(jsonData)) {
                    this._importPlotsFromJson(jsonData);
                    return;
                }
            } catch (_) {
                // Not JSON, proceed as text
            }

            // For text files, use AI to extract episodes
            await this._extractPlotsFromText(rawText);
        };
        reader.readAsText(file);
    },

    _importPlotsFromJson(arr) {
        const data = AppState.data.forumData;
        if (!AppState.data.broadcast.plotDrafts) AppState.data.broadcast.plotDrafts = [];
        const existingNums = new Set(AppState.data.broadcast.plotDrafts.map(d => d.episodeNumber));

        let imported = 0;
        arr.forEach((item, i) => {
            const epNum = item.episodeNumber || item.episode || (i + 1);
            if (existingNums.has(epNum)) return; // skip duplicates
            AppState.data.broadcast.plotDrafts.push({
                id: Utils.generateId(),
                episodeNumber: epNum,
                title: item.title || `第${epNum}話`,
                summary: item.summary || item.content || '',
                isPublished: false,
                importedAt: Date.now(),
                publishedAt: null
            });
            imported++;
        });

        Utils.saveData();
        this.closePlotImportModal();
        this.renderPlotDraftList();
        Utils.showToast(I18n.t('t.forum_plots_imported', { n: imported }));
    },

    // ===== 长文本分片：每片约 4 万字，切点往前找最近空行/换行，不在句子中间下刀 =====
    _splitPlotText(text, size = 40000) {
        const chunks = [];
        let pos = 0;
        while (pos < text.length) {
            let end = Math.min(pos + size, text.length);
            if (end < text.length) {
                const floor = pos + Math.floor(size * 0.6);
                const win = text.slice(floor, end);
                let cut = win.lastIndexOf('\n\n');
                if (cut < 0) cut = win.lastIndexOf('\n');
                if (cut >= 0) end = floor + cut + 1;
            }
            chunks.push(text.slice(pos, end));
            pos = end;
        }
        return chunks;
    },

    // 解析结果按话号合并：后来的覆盖先来的（跨片被切开的半话由后一片输出合并版）
    _mergePlotEpisodes(list, incoming) {
        incoming.forEach(item => {
            const num = Number(item.episodeNumber);
            if (!Number.isFinite(num)) { list.push(item); return; }
            item.episodeNumber = num;
            const idx = list.findIndex(x => x.episodeNumber === num);
            if (idx >= 0) list[idx] = item; else list.push(item);
        });
        list.sort((a, b) => (a.episodeNumber || 0) - (b.episodeNumber || 0));
        return list;
    },

    _plotExtractSystemPrompt() {
        // v2.281：summary 欄＝総結と同じ一話ブロック（タイトル行なし）。行頭ラベルは parseEpisodeBlocks が読むので中国語表記固定
        return `あなたは物語テキスト（アニメ・漫画・小説・チャットログなど）から各話の要約を抽出する専門家です。
この要約はのちに原文の代わりとなり、ファンがこの作品について語るときに参照できる唯一の記録になります。原文のうち、あとで話題に上るものはここに残してください。

以下のテキストから、各話/各章のタイトルと要約を抽出してJSON配列で出力してください。

ルール:
- 各要素は { "episodeNumber": 数字, "title": "話タイトル", "summary": "要約" } の形式
- 【最重要・言語】title と summary は必ず原文と同じ言語で書くこと。原文が中国語なら中国語、日本語なら日本語、英語なら英語。翻訳・言語変換は禁止（原文の細かいニュアンスが失われるため）
- 元テキストに話番号がある場合はそれを使用。ない場合は連番
- 出力はJSON配列のみ（説明文なし）
- 【JSON】summary は複数行になる。文字列の中の改行は必ず \\n と書くこと（JSON 文字列の中に生の改行を入れない）

summary の書式（タイトル行は書かない。上から順に、各行を改行で区切る）:
一句话：この話をひと言で言うと何か
あらすじ（一段落）
・名场面・名台词：その場の画面と状況をひと言で —— 「原文の台詞」
关键词：語／語／語
- 行頭の「一句话：」「・名场面・名台词：」「关键词：」は、原文が何語であってもこの表記のまま書くこと（プログラムがこの印で行を読み分ける）
- 「一句话：」の行は 30〜40 字で、この話が何の話かを言い切る
- 名場面・名台詞の行は 0〜3 行。無い話では書かない

あらすじ:
- 長さは原文に合わせる：数千字ある話は 200〜400 字、短い話は 2〜3 文で足りる
- 結果と転換点を書き、過程を一歩ずつなぞらない：戦い・謎解き・準備のような場面は、何を使ってどうなったかが分かれば十分
- この話で何が起きたか、誰と誰の関係がどう変わったか、状況がどこへ向かったかを書く
- 次のようなものは、その話でついでに触れられただけでも、具体的な名前や数をそのまま書き、「〜など」とひとまとめにしない：
  · 名前のある脇役とその立場
  · 名前のある物・食べ物・場所・技
  · 登場人物どうしの約束・合図・形見
  · 具体的な数字や年
  · その話で片付かなかったこと：見つかったのに処理されていない弱み、見られたのに口に出されなかったこと、残った疑問
- あらすじの中で会話や心の動きを言い換えるときは鉤括弧を使わず、台詞をこしらえない。捏造禁止

名場面・名台詞:
- 視聴者の目で選ぶ：この作品がずっと先まで進んだとき、見てきた人がこの話を思い出して、また話題にし、引用し、噛みしめるのはどの場面・どの一言か
- 選ぶ価値があるのはたいてい：人物がふだん見せない顔を見せた瞬間、二人の関係がそこから変わった瞬間；一言で人物が立ち、最後まで覚えられる台詞；感情や状況がそこで頂点に達した場面；張りつめた中でふっと笑わせる一幕
- 設定の説明や作戦の手順は、どれほど込み入っていても名場面に入れない
- 淡々とした繋ぎの話で一行も書かないのは普通のこと。数合わせに普通の会話を入れない
- 台詞は原文から一字一句そのまま写す：原文の言語のまま、翻訳しない、整えない、句読点も変えない
- 一行に引くのは肝心の一、二文だけ。長い台詞は核心の文だけを抜き出す
- 原文で地の文に隔てられた二つの台詞は「前の文」「後の文」と並べて書き、一文につなげず、原文にない字を足さない

关键词:
- この話に固有のものを挙げる：名前のある脇役、物、食べ物、場所、技、合図
- 各語は原文に出てくる一番核になる短い呼び名で書き、修飾語は付けない
- 日本の視聴者が使う日本語表記が原文と違うときは、後ろに全角括弧で添えて「原文の書き方（日本語表記）」とする。仮名と漢字のどちらもよく使われるなら括弧の中に読点で並べる。字形がまったく同じなら括弧は付けない
- 前の話ですでに挙げていて、この話ではついでに出てくるだけのものは繰り返さない
- ほぼ毎話出てくる主要人物は挙げない
- 一話につき 3〜8 語、「／」で区切る

例（原文が中国語の場合）:
[{"episodeNumber":1,"title":"第1话 初遇","summary":"一句话：雨夜的车站里，主人公捡到一把没有署名的伞，引出了失主的线索。\\n主人公在末班车开走后的车站捡到一把伞……\\n・名场面・名台词：站台的灯一盏盏熄灭 —— 「这把伞，我会还给你的」\\n关键词：无名伞（名無しの傘）／末班车（終電）／站务员老周（駅員の周さん）"},{"episodeNumber":2,"title":"第2话 约定","summary":"一句话：……\\n……\\n关键词：……"}]

例（原文が日本語の場合）:
[{"episodeNumber":1,"title":"第1話 始まり","summary":"一句话：主人公が魔法学校に入学し、同級生Bと寮の同室になる。\\n主人公が魔法学校に入学する。同級生のBと出会い……\\n关键词：入学式／銀の鍵／旧校舎"},{"episodeNumber":2,"title":"第2話 試練","summary":"一句话：……\\n……\\n关键词：……"}]`;
    },

    // 分片 i（0 起）的用户消息：非首片带上一片尾巴，让被切开的半话能缝上、话号能接上
    _plotChunkMessage(chunk, i, total, prevLast) {
        if (total <= 1) return chunk;
        let head = `【分片 ${i + 1}/${total}】このテキストは長い原文の一部です。`;
        if (i > 0 && prevLast) {
            head += `前の部分は第 ${prevLast.episodeNumber} 話「${prevLast.title || ''}」まで解析済みで、その summary は次の通り：\n${prevLast.summary || ''}\n\nこの部分の冒頭がその話の続きであれば、同じ episodeNumber（${prevLast.episodeNumber}）を使い、前の summary と合わせた完成版の summary を（同じ書式で）出力すること。そうでなければ ${prevLast.episodeNumber + 1} から続けて番号を振る（原文に話番号があればそれを優先）。`;
        } else if (i > 0) {
            head += `前の部分では話が検出されなかったため、1 から番号を振ること。`;
        }
        if (i < total - 1) head += `この部分の末尾は途中で切れている可能性がある。`;
        return `${head}\n\n────────\n\n${chunk}`;
    },

    async _extractPlotsFromText(rawText) {
        const preview = document.getElementById('plotImportPreview');
        const _esc = s => Utils.escapeHtml(s || '');
        const hint = msg => `<div style="padding:12px;color:var(--text-secondary);font-size:13px;">${_esc(msg)}</div>`;

        await Utils.withLock('plotImport', async () => {
            const chunks = this._splitPlotText(rawText);
            const total = chunks.length;
            preview.innerHTML = hint(I18n.t('forum.plot_import_plan', { n: rawText.length.toLocaleString(), c: total }));

            const collected = [];
            let failed = null; // { i, e }
            try {
                for (let i = 0; i < total; i++) {
                    preview.innerHTML = hint(I18n.t('forum.plot_import_progress', { i: i + 1, c: total }));
                    const prevLast = collected.length ? collected[collected.length - 1] : null;
                    const messages = [{ role: 'user', content: this._plotChunkMessage(chunks[i], i, total, prevLast) }];
                    let parsed;
                    try {
                        const response = await Utils.callChatAPI(messages, this._plotExtractSystemPrompt());
                        const jsonMatch = response.match(/\[[\s\S]*\]/);
                        if (!jsonMatch) throw new Error(I18n.t('t.forum_ai_parse_failed'));
                        parsed = JSON.parse(jsonMatch[0]);
                        if (!Array.isArray(parsed)) throw new Error(I18n.t('t.forum_ai_parse_failed'));
                    } catch (err) {
                        // 失败保留已解析的：中途某片挂了，前面的结果照常进预览
                        console.error('[PlotImport] chunk', i + 1, err);
                        failed = { i: i + 1, e: err.message };
                        break;
                    }
                    this._mergePlotEpisodes(collected, parsed);
                }
            } catch (err) {
                Utils.showToast(I18n.t('t.forum_ai_parse_error') + err.message);
                preview.innerHTML = '';
                console.error('[PlotImport]', err);
                return;
            }

            if (collected.length === 0) {
                Utils.showToast(failed ? I18n.t('t.forum_ai_parse_error') + failed.e : I18n.t('t.forum_no_plots_found'));
                preview.innerHTML = '';
                return;
            }

            const warn = failed
                ? `<div style="padding:8px;font-size:12px;color:var(--danger,#c0392b);">${_esc(I18n.t('forum.plot_import_partial', { i: failed.i, e: failed.e, n: collected.length }))}</div>`
                : '';
            preview.innerHTML = `
                ${warn}
                <div style="padding:8px;font-size:13px;color:var(--text-secondary);">
                    ${_esc(I18n.t('forum.plot_import_detected', { n: collected.length }))}
                </div>
                <div style="max-height:200px;overflow-y:auto;padding:0 8px;">
                    ${collected.map(p => `
                        <div style="padding:6px 0;border-bottom:1px solid var(--border-light);font-size:12px;">
                            <strong>${_esc(p.title || `#${p.episodeNumber}`)}</strong>
                            <div style="color:var(--text-secondary);margin-top:2px;">${_esc((p.summary || '').slice(0, 60))}...</div>
                        </div>
                    `).join('')}
                </div>
                <button class="glass-btn primary" style="width:100%;margin-top:8px;" onclick="Forum._confirmPlotImport()">
                    ${_esc(I18n.t('forum.plot_import_btn', { n: collected.length }))}
                </button>`;

            // Store temporarily for confirmation
            this._pendingPlotImport = collected;
        }, () => Utils.showToast(I18n.t('forum.plot_import_progress', { i: '…', c: '…' })));
    },

    _confirmPlotImport() {
        if (!this._pendingPlotImport) return;
        this._importPlotsFromJson(this._pendingPlotImport);
        this._pendingPlotImport = null;
    },

    renderPlotDraftList() {
        const container = document.getElementById('plotDraftList');
        if (!container) return;

        const data = AppState.data.forumData;
        if (!AppState.data.broadcast.plotDrafts) AppState.data.broadcast.plotDrafts = [];
        const drafts = AppState.data.broadcast.plotDrafts;

        if (drafts.length === 0) {
            container.innerHTML = `<div class="empty-state"><div class="empty-state-text">${I18n.t('bc.draft_empty')}</div><div class="empty-state-hint">${I18n.t('bc.draft_empty_hint')}</div></div>`;
            return;
        }

        const _esc = s => Utils.escapeHtml(s || '');
        container.innerHTML = drafts.map(d => {
            const statusClass = d.isPublished ? 'plot-draft-published' : 'plot-draft-pending';
            const statusLabel = d.isPublished ? I18n.t('bc.draft_published') : I18n.t('bc.draft_unpublished');
            const statusColor = d.isPublished ? '#34c759' : '#ff9500';
            return `
            <div class="plot-draft-item ${statusClass}" style="display:flex;align-items:center;gap:8px;padding:8px 0;border-bottom:1px solid var(--border-light);">
                <span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${statusColor};flex-shrink:0;"></span>
                <div style="flex:1;min-width:0;">
                    <div style="font-size:13px;font-weight:600;">${_esc(d.title)}</div>
                    <div style="font-size:11px;color:var(--text-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${_esc((d.summary || '').slice(0, 50))}</div>
                </div>
                <span style="font-size:10px;color:${statusColor};white-space:nowrap;">${statusLabel}</span>
                ${d.isPublished ? '' : `
                    <button class="glass-btn mini" onclick="Forum.editPlotDraft('${d.id}')">${I18n.t('btn.edit')}</button>
                    <button class="glass-btn mini primary" onclick="Forum.publishPlotDraft('${d.id}')">${I18n.t('bc.draft_publish')}</button>
                `}
                <button class="glass-btn mini danger" onclick="Forum.deletePlotDraft('${d.id}')">×</button>
            </div>`;
        }).join('');
    },

    publishPlotDraft(draftId) {
        const data = AppState.data.forumData;
        if (!AppState.data.broadcast.plotDrafts) return;
        const draft = AppState.data.broadcast.plotDrafts.find(d => d.id === draftId);
        if (!draft || draft.isPublished) return;

        // Add to plotProgress (same as addPlotEntry logic)
        if (!AppState.data.broadcast.plotProgress) AppState.data.broadcast.plotProgress = [];
        const draftPlot = {
            id: Utils.generateId(),
            title: draft.title,
            content: draft.summary,
            timestamp: Date.now()
        };
        // v2.281：内容真有「一句话/关键词」行才算总结格式（旧草稿照原文处理），总结时原样搬、不压第二遍
        if (typeof TimelineSummary !== 'undefined' && TimelineSummary.isSummaryForm(draft.summary)) draftPlot.summaryForm = true;
        AppState.data.broadcast.plotProgress.push(draftPlot);

        // Mark draft as published
        draft.isPublished = true;
        draft.publishedAt = Date.now();

        // Handle pending goods release (same as addPlotEntry)
        const pendingGoods = (AppState.data.broadcast.officialInfo || []).filter(e => e.pendingRelease && e.category === 'goods');
        if (pendingGoods.length > 0) {
            const newPlot = AppState.data.broadcast.plotProgress[AppState.data.broadcast.plotProgress.length - 1];
            pendingGoods.forEach(goods => {
                // 原「预告 / 受注中」条目保留，pendingRelease 置 false；其 goods.status 不变（历史记录）
                goods.pendingRelease = false;
                const releaseEntry = {
                    id: Utils.generateId(),
                    title: `【発売】${goods.title || goods.content.slice(0, 15)} `,
                    content: `${goods.content} \n（正式発売！商品の発送が始まっています。）`,
                    category: 'goods',
                    afterPlotId: newPlot.id,
                    sourceNpcId: goods.sourceNpcId || null,
                    sourceNpcIds: goods.sourceNpcIds || [],
                    timestamp: Date.now() + 1,
                    isGoodsRelease: true
                };
                // 结构化周边：発売条目继承原 goods 块，status 设为「贩售中」
                // sourceGoodsId：关联原条目，让商品图在「预告/受注中 ↔ 発売副本」间同步（见 _generateGoodsImage / _linkedGoodsEntries）
                if (goods.goods) {
                    releaseEntry.goods = { ...goods.goods, status: '贩售中', sourceGoodsId: goods.id };
                }
                AppState.data.broadcast.officialInfo.push(releaseEntry);

                // 周边正式入市 → 上事件总线（v2.192 B3；source 用 mercari = 点击直达市场）
                Utils.emitEvent('goods_announced', 'mercari', {
                    title: (releaseEntry.goods && releaseEntry.goods.name) || goods.title || '',
                    summary: '正式発売開始'
                });
            });
        }

        Utils.saveData();

        // Emit event
        Utils.emitEvent('plot_published', 'forum', { title: draft.title, summary: draft.summary.slice(0, 80) });

        // メロンブックス商品ステータス連動
        const draftPlotId = AppState.data.broadcast.plotProgress[AppState.data.broadcast.plotProgress.length - 1]?.id;
        if (draftPlotId && typeof Melonbooks !== 'undefined' && Melonbooks.onPlotPublished) {
            Melonbooks.onPlotPublished(draftPlotId);
        }
        if (draftPlotId && typeof Mercari !== 'undefined' && Mercari.onPlotPublished) Mercari.onPlotPublished(draftPlotId);
        if (draftPlotId && typeof Wandoro !== 'undefined' && Wandoro.onPlotPublished) Wandoro.onPlotPublished(draftPlotId);   // v2.129.0 完結前：草稿发布也起一轮 ワンドロ（抽到 wandoro.js、缺失则 no-op）

        this.renderPlotDraftList();
        this.renderPlotList();
        Utils.showToast(I18n.t('t.forum_draft_published', { n: draft.title }));

        // Show goods quick banner
        this._showGoodsQuickBanner();
        this.checkTimelineBudget();

        // 日本同人圈自动生成 — pixiv 独立开关
        if (AppState.data.pixivData?.settings?.autoGenOnNewPlot) {
            const genCount = Math.max(1, Math.min(5, AppState.data.pixivData.settings.autoGenCount || 1));
            setTimeout(async () => {
                for (let _gi = 0; _gi < genCount; _gi++) {
                    await PixivNovel.autoGenerateNovel().catch(e => console.warn('[AutoGen]', e));
                }
            }, 300);
        }

        // v2.73.6: 中文同人圈自动生成 — 微博 + lofter 共享 lofter 开关、跟 pixiv 完全解绑
        // （之前 lofter hook 在草稿发布分支完全缺失、本次补齐 + recentPlotSummary 之前永远空串、本次传草稿 title + summary）
        if (typeof Lofter !== 'undefined' && AppState.data.lofterData?.settings?.autoGenOnNewPlot) {
            const plotSummary = `${draft.title} — ${(draft.summary || draft.content || '').slice(0, 120)}`;
            if (typeof Weibo !== 'undefined' && AppState.data.weiboData) {
                const wbCount = AppState.data.weiboData.autoGenWeiboCount || 4;
                setTimeout(() => {
                    Weibo._generateNpcWeibos(wbCount, plotSummary).catch(e => console.warn('[Weibo autoGen]', e));
                    Weibo._maybeSeedHotsearch(plotSummary).catch(e => console.warn('[Weibo hotsearch]', e));
                }, 500);
            }
            const lofCount = Math.max(1, Math.min(5, AppState.data.lofterData.settings.autoGenCount || 2));
            setTimeout(() => Lofter._autoGenerateOnPlot(lofCount, plotSummary).catch(e => console.warn('[Lofter autoGen]', e)), 700);
        }
    },

    editPlotDraft(draftId) {
        const data = AppState.data.forumData;
        if (!AppState.data.broadcast.plotDrafts) return;
        const draft = AppState.data.broadcast.plotDrafts.find(d => d.id === draftId);
        if (!draft || draft.isPublished) return;

        const newTitle = prompt(I18n.t('forum.draft_title_prompt', 'タイトル:'), draft.title);
        if (newTitle === null) return;
        // 多行的总结格式草稿不走单行 prompt()（换行会被压平、行标记失效），只改标题；正文发布后在剧情里编辑
        const _multiline = /\n/.test(draft.summary || '');
        const newSummary = _multiline ? draft.summary : prompt(I18n.t('forum.draft_summary_prompt', 'あらすじ:'), draft.summary);
        if (newSummary === null) return;

        draft.title = newTitle.trim() || draft.title;
        draft.summary = newSummary.trim() || draft.summary;
        Utils.saveData();
        this.renderPlotDraftList();
        Utils.showToast(I18n.t('t.forum_draft_updated', '✓ 草稿を更新しました'));
    },

    deletePlotDraft(draftId) {
        const data = AppState.data.forumData;
        if (!AppState.data.broadcast.plotDrafts) return;
        AppState.data.broadcast.plotDrafts = AppState.data.broadcast.plotDrafts.filter(d => d.id !== draftId);
        Utils.saveData();
        this.renderPlotDraftList();
    },

    // ===== 常驻讨論串 =====
    showCreatePersistentThreadModal() {
        document.getElementById('persistentThreadModal').classList.add('active');
        document.getElementById('persistentThreadTitle').value = '';
        document.getElementById('persistentThreadKeywords').value = '';
        document.getElementById('persistentThreadType').value = 'custom';
        this._updatePersistentPreset();
    },

    _updatePersistentPreset() {
        const type = document.getElementById('persistentThreadType').value;
        const titleEl = document.getElementById('persistentThreadTitle');
        const kwEl = document.getElementById('persistentThreadKeywords');
        const presets = {
            goods: { title: 'グッズ総合スレ', keywords: 'グッズ,周辺,物販,アクスタ,缶バッジ,ぬいぐるみ,goods' },
            cp: { title: 'CP総合スレ', keywords: 'カプ,推しカプ,CP,尊い,公式,関係' },
            analysis: { title: '考察総合スレ', keywords: '考察,伏線,考察班,深読み,仮説,理論' },
            custom: { title: '', keywords: '' }
        };
        const preset = presets[type] || presets.custom;
        if (type !== 'custom') {
            titleEl.value = preset.title;
            kwEl.value = preset.keywords;
        }
    },

    createPersistentThread() {
        const title = document.getElementById('persistentThreadTitle').value.trim();
        const keywordsRaw = document.getElementById('persistentThreadKeywords').value.trim();
        if (!title) { Utils.showToast(I18n.t('t.forum_title_required', 'タイトルを入力してください')); return; }

        const keywords = keywordsRaw.split(/[,，、\s]+/).filter(Boolean);
        const data = AppState.data.forumData;
        if (!data.threads) data.threads = [];

        const threadId = Utils.generateId();
        data.threads.unshift({
            id: threadId,
            title: `【総合】${title}`,
            content: `ここは ${title} です。関連する話題をまとめて語りましょう。`,
            author: '名無しさん',
            authorId: this.generateAnonId(),
            timestamp: Date.now(),
            threadType: 'persistent',
            isPersistent: true,
            keywords: keywords,
            replies: [],
            partNum: 1
        });

        Utils.saveData();
        document.getElementById('persistentThreadModal').classList.remove('active');
        this.renderThreadList();
        Utils.showToast(I18n.t('t.forum_persistent_thread_created', { n: title }));
    },

    _matchPersistentThread(content) {
        const data = AppState.data.forumData;
        const threads = (data.threads || []).filter(t => t.isPersistent && (t.replies || []).length < this.THREAD_REPLY_LIMIT);
        if (threads.length === 0) return null;

        const contentLower = (content || '').toLowerCase();
        for (const thread of threads) {
            const keywords = thread.keywords || [];
            const matchCount = keywords.filter(kw => contentLower.includes(kw.toLowerCase())).length;
            if (matchCount > 0) return thread;
        }
        return null;
    },

    _getPersistentThreadContext() {
        const data = AppState.data.forumData;
        const persistent = (data.threads || []).filter(t => t.isPersistent);
        if (persistent.length === 0) return '';

        return `\n【常驻ディスカッションスレ】
以下の常驻スレッドが存在します。生成したレスの内容がこれらのキーワードに強くマッチする場合、===PERSISTENT_REPLY===マーカーを使って該当する常驻スレへの新レスとして出力することができます（任意）:
${persistent.map(t => {
            const replyCount = (t.replies || []).length;
            const full = replyCount >= this.THREAD_REPLY_LIMIT;
            return `- 「${t.title}」(id: ${t.id}, keywords: ${(t.keywords || []).join('/')}, ${replyCount}レス${full ? ' ※満員' : ''})`;
        }).join('\n')}

常驻スレへのレスを出力する場合のフォーマット:
===PERSISTENT_REPLY===
THREAD_ID: [上記のid]
AUTHOR: 名無しさん
CONTENT:
（レス内容）
`;
    },

});
