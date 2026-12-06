// 世界观上下文 — 全项目「平台 API」（v2.194.0 从 js/forum.js 抽出，架构报告 P1-⑦）
// 消费方：forum/twitter/weibo/lofter/magazine/melonbooks/niconico/pixiv-novel/mercari/wandoro/video-gen/line
// 兼容别名 Forum.getWorldContext() 永久保留（转发到这里）；新代码请直接调 WorldContext.get()
// 运行时依赖：AppState / Utils.getActiveWorldBookIds / Forum._getNpcLabel / OFFICIAL_CATEGORIES（forum.js 顶部 const，
// 跨脚本共享全局词法环境）——均为调用时才解引用，本文件虽先于 forum.js 加载亦安全（首次调用远在两者执行完之后）
const WorldContext = {
    // opts.scan：可选，回帖类调用传入的已有讨论文字，用于触发更早集的完整块
    // opts.audience：可选。缺省 = 论坛口径（带【论坛规则】和写给论坛 NPC 的讨论指示），所有旧调用方不变。
    //   'magazine' = 读者不是论坛 NPC（杂志的记者/受访者/作品里的角色）：不带【论坛规则】，
    //   讨论指示换成不指定读者身份的「时间线的读法」，其中的事实性约束（公开范围、演出≠角色认知、强弱照原文）保留
    get(opts) {
        const data = AppState.data.forumData;
        const _neutral = !!(opts && opts.audience === 'magazine');
        let context = '';
        // 世界书条目的插入位置（v2.291.0）：entry.position = 'first' | 'last'，缺省 = 默认位置（世界观设定之后）。
        // first → 整块最前；last → 整块最末（时间线与讨论范围规则之后，离各板块的任务指令最近）。
        // 没有任何条目设过位置时，输出与旧版逐字节相同。
        const _wbIds = Utils.getActiveWorldBookIds();
        const _wbPos = e => (e.position === 'first' || e.position === 'last') ? e.position : 'default';
        const _wbBlock = (pos) => {
            let out = '';
            _wbIds.forEach(wbId => {
                const book = (AppState.data.worldBooks || []).find(b => b.id === wbId);
                if (!book || !book.entries) return;
                const enabled = book.entries.filter(e => e.enabled !== false);
                const mine = enabled.filter(e => _wbPos(e) === pos);
                // 默认位置：整本都没挪过位置时照旧输出书名行（哪怕没有启用条目）；条目全被挪走则不留空书名
                if (!mine.length && !(pos === 'default' && mine.length === enabled.length)) return;
                out += `【世界书「${book.name}」】\n`;
                mine.forEach(e => { out += `[${e.title}] ${e.content}\n`; });
                out += '\n';
            });
            return out;
        };
        const _wbLast = _wbBlock('last');
        context += _wbBlock('first');
        if (AppState.data.broadcast.worldSetting) context += `【世界观设定】\n${AppState.data.broadcast.worldSetting}\n\n`;
        context += _wbBlock('default');
        if (data.forumRules && !_neutral) context += `【论坛规则】\n${data.forumRules}\n\n`;

        const plotProgress = AppState.data.broadcast.plotProgress || [];
        const officialInfo = AppState.data.broadcast.officialInfo || [];
        const mergedSummaries = AppState.data.broadcast.mergedSummaries || [];
        // 旧字段向前兼容
        const plotSummaries = AppState.data.broadcast.plotSummaries || [];
        const officialSummaries = AppState.data.broadcast.officialSummaries || [];

        if (!plotProgress.length && !officialInfo.length && !mergedSummaries.length && !plotSummaries.length && !officialSummaries.length) {
            if (typeof Anniversary !== 'undefined') context += Anniversary.getContextSection();
            return context + _wbLast;
        }

        // ── 合并时间线 ──────────────────────────────────────────────
        context += `【剧情与情报时间线（按事件顺序）】\n`;
        context += `⚠️ 重要说明：\n`;
        context += `- 时间线严格按顺序排列；官方情报标注了其发布节点（在某话之后）\n`;
        context += `- 若情报内容提及"即将播出X / 先行放送 / 预计发布"等，表示粉丝知道"X即将来临"，但X的具体内容尚不存在于时间线中，禁止捏造X的内容\n`;
        context += `- 官方情报（如贺图、周边、访谈）是在其标注的剧情节点之后才发布的，不能将其视为伏笔或提前知晓的信息\n\n`;

        // 已覆盖 ID 集合（合并总结 + 旧字段兼容）
        const plotCoveredSet = new Set([
            ...mergedSummaries.flatMap(s => s.coveredPlotIds || []),
            ...plotSummaries.flatMap(s => s.coveredIds || [])
        ]);
        const offCoveredSet = new Set([
            ...mergedSummaries.flatMap(s => s?.coveredInfoIds || []),
            ...officialSummaries.flatMap(s => s.coveredIds || [])
        ]);

        // 较早的历史内容——已压缩为总结
        const hasSummaries = mergedSummaries.length > 0 || plotSummaries.length > 0 || officialSummaries.length > 0;
        if (hasSummaries) {
            context += `── 早期内容总结（已压缩）──\n`;
            // 超量时更早各期改为「索引 + 触发块」；未超量 _compact 为 null，输出与旧版逐字节相同
            const _compact = WorldContext._compactOlder(AppState.data.broadcast, plotCoveredSet, offCoveredSet, opts);
            if (_compact) context += `（说明：较早各期只列出每一集的「【标题】一句话」索引；完整展开的几集是与当前话题相关的内容。索引中列出的每一集都已经播出。）\n`;
            mergedSummaries.forEach((s, i) => {
                const titleList = (s.titleIndex || []).join('、') || `共${(s.coveredPlotIds || []).length}条剧情`;
                const body = _compact && _compact.has(i) ? _compact.get(i) : s.content;
                context += `[综合总结·第${i + 1}期（涵盖：${titleList}）]\n${body}\n\n`;
            });
            // 旧字段兼容输出
            plotSummaries.forEach((s, i) => {
                const titleList = (s.titleIndex || []).join('、') || `共${s.coveredIds.length}条`;
                context += `[剧情总结·第${i + 1}期（涵盖：${titleList}）]\n${s.content}\n\n`;
            });
            officialSummaries.forEach((s, i) => {
                const titleList = (s.titleIndex || []).join('、') || `共${s.coveredIds.length}条`;
                context += `[情报总结·第${i + 1}期（涵盖：${titleList}）]\n${s.content}\n\n`;
            });
            // ⚠️ 关键提示：总结内的所有事件均为已发生历史事实
            if (_neutral) context += `⚠️ 【重要】上述总结所涵盖的全部剧情均为【已播出/已发生】的历史事实，所有官方情报均为【已公开发布】的真实内容。\n\n`;
            else context += `⚠️ 【重要】上述总结所涵盖的全部剧情均为【已播出/已发生】的历史事实，所有官方情报均为【已公开发布】的真实内容。论坛NPC在讨论时必须将这些事件视为早已发生过的历史——禁止出现"期待播出""何时动画化""希望官方能做"等与已发生事件相矛盾的说法。\n\n`;
            context += `── 近期详细内容 ──\n\n`;
        }

        const remainingPlot = plotProgress.filter(p => !plotCoveredSet.has(p.id));
        const remainingOfficial = officialInfo.filter(e => !offCoveredSet.has(e.id));

        // 辅助：生成情报的来源标签（含 NPC 归属）
        const _entryLabel = (e) => {
            const cat = OFFICIAL_CATEGORIES[e.category] || { label: e.category };
            let npcPart = '';
            if (e.category === 'twitter' && e.sourceNpcId) {
                const lbl = Forum._getNpcLabel([e.sourceNpcId]);
                if (lbl) npcPart = `·${lbl}`;
            } else if (e.category === 'interview' && e.sourceNpcIds?.length) {
                const lbl = Forum._getNpcLabel(e.sourceNpcIds);
                if (lbl) npcPart = `·${lbl}`;
            }
            return `${cat.labelJa || cat.label}${npcPart}`;
        };

        // title 为空时用内容前 20 字代替
        const _entryTitle = (e) => e.title || (e.content.slice(0, 20) + (e.content.length > 20 ? '…' : ''));

        // 结构化周边：在 content 前多输出一行属性标签；旧式周边（无 goods 块）返回空串
        const _goodsAttrLine = (e) => {
            if (e.category !== 'goods' || !e.goods) return '';
            const g = e.goods;
            const parts = [`类型:${g.type}`];
            if (g.blindBox) {
                const n = (g.charNames || []).length;
                parts.push(`形式:盲盒(ブラインド・全${n}種ランダム、推し以外も混入)`);
                parts.push(`単価:¥${g.price}`);
                if (g.boxPrice) parts.push(`BOX:¥${g.boxPrice}`);
            } else {
                parts.push(`价格:¥${g.price}`);
            }
            parts.push(`稀缺度:${g.rarity}`, `状态:${g.status}`);
            if (g.source) parts.push(`来源:${g.source}`);
            return `   ${parts.join('｜')}\n`;
        };

        if (remainingPlot.length === 0 && !hasSummaries) {
            // 真的还没有任何剧情（预热期）：所有官方情报直接平铺
            remainingOfficial.forEach(e => {
                context += `[官方情报·${_entryLabel(e)}]《${_entryTitle(e)}》\n${_goodsAttrLine(e)}${e.content}\n\n`;
            });
        } else if (remainingPlot.length === 0 && hasSummaries) {
            // 全部剧情已总结，剩余情报紧接总结之后输出
            if (remainingOfficial.length > 0) {
                context += `── 总结后新增情报 ──\n`;
                remainingOfficial.forEach(e => {
                    context += `[官方情报·${_entryLabel(e)}]《${_entryTitle(e)}》\n${_goodsAttrLine(e)}${e.content}\n\n`;
                });
            }
        } else {
            // 剧情开始前的官方情报（afterPlotId 为空 = 时机不明/早期）
            const prePlot = remainingOfficial
                .filter(e => !e.afterPlotId)
                .sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
            if (prePlot.length > 0) {
                context += `── 剧情开始前 ──\n`;
                prePlot.forEach((e, idx) => {
                    const seqLabel = prePlot.length > 1 ? ` 第${idx + 1}弾` : '';
                    context += `[官方情报·${_entryLabel(e)}]《${_entryTitle(e)}》${seqLabel ? `（${seqLabel}）` : ''}\n${_goodsAttrLine(e)}${e.content}\n\n`;
                });
            }

            // 将剧情条目与其后的官方情报交织输出
            remainingPlot.forEach(plot => {
                context += `--- ${plot.title} ---\n${plot.content}\n\n`;
                // 按 timestamp 升序排列，确保 AI 知道先后顺序
                const afterThis = remainingOfficial
                    .filter(e => e.afterPlotId === plot.id)
                    .sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
                afterThis.forEach((e, idx) => {
                    const seqLabel = afterThis.length > 1 ? ` 第${idx + 1}弾` : '';
                    context += `  ↳ [官方情报·${_entryLabel(e)}]《${_entryTitle(e)}》（${plot.title}播出後${seqLabel}）\n${_goodsAttrLine(e)}${e.content}\n\n`;
                });
            });

            // 孤儿情报兜底：afterPlotId 有值，但指向的剧情已被总结覆盖（不在 remainingPlot 中），
            // 既进不了「剧情开始前」也匹配不到任何交织节点，防止被静默丢弃
            const remainingPlotIds = new Set(remainingPlot.map(p => p.id));
            const orphanOfficial = remainingOfficial
                .filter(e => e.afterPlotId && !remainingPlotIds.has(e.afterPlotId))
                .sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
            if (orphanOfficial.length > 0) {
                context += `── 历史剧情节点之后新增情报 ──\n`;
                orphanOfficial.forEach((e, idx) => {
                    const seqLabel = orphanOfficial.length > 1 ? ` 第${idx + 1}弾` : '';
                    context += `[官方情报·${_entryLabel(e)}]《${_entryTitle(e)}》${seqLabel ? `（${seqLabel}）` : ''}\n${_goodsAttrLine(e)}${e.content}\n\n`;
                });
            }
        }

        if (_neutral) {
            context += `【时间线的读法】\n`;
            context += `- 时间线中已明确记录的剧情与情报，才是已经公开的内容\n`;
            context += `- 各官方情报在其标注的剧情节点之后才公开\n`;
            context += `- 时间线末尾的"预告/即将放送"类情报只代表这件事已被预告，其实际内容尚不存在\n`;
            context += `- ⚠️ 动画演出 ≠ 角色认知：剧情描述是面向观众的叙事（包含回忆画面、旁白、闪回、蒙太奇等演出手法）。角色只知道自己在故事中实际获得的信息，观众通过演出看到的画面不等于角色本人看到的\n`;
            context += `- ⚠️ 强弱/胜负/能力对比：时间线中明确记录的强弱关系、胜负结果是不可动摇的事实，必须按原文描述，禁止"平衡化"，禁止基于角色性别、体型做任何强度预设\n\n`;
        } else {
            context += `【当前讨论范围】请根据以上时间线内容生成讨论。NPC们应该：\n`;
            context += `- 只知道时间线中已明确记录的剧情与情报内容\n`;
            context += `- 各官方情报在其标注的剧情节点之后才被粉丝所知\n`;
            context += `- 若时间线末尾出现"预告/即将放送"类情报，NPC可以期待、猜测，但不能知道其实际内容\n`;
            context += `- ⚠️ 动画演出 ≠ 角色认知：剧情描述是面向观众的叙事（包含回忆画面、旁白、闪回、蒙太奇等演出手法）。角色只知道自己在故事中实际获得的信息——例如角色A看角色B的日记，观众看到了配合日记内容的过去影像回闪，但角色A只是在读日记文字，并没有"看到"那些过去的画面。讨论时必须区分"观众通过演出了解到的信息"和"角色本人实际知道的信息"\n`;
            context += `- ⚠️ 强弱/胜负/能力对比：时间线中明确记录的强弱关系、胜负结果是不可动摇的事实，讨论时必须按原文描述，禁止"平衡化"（如把"A轻松击败B"演绎成"势均力敌"），禁止基于角色性别、体型做任何强度预设\n\n`;

        }

        if (typeof Anniversary !== 'undefined') context += Anniversary.getContextSection();
        return context + _wbLast;
    },

    // 总结估算量超过阈值一半且多于 2 期时：最近 2 期之外的每期切成集，
    // 输出「【标题】一句话」索引，被关键词触发/回想选中的集换成完整块。返回 Map<期下标, 正文> 或 null
    _compactOlder(b, plotCoveredSet, offCoveredSet, opts) {
        if (typeof TimelineSummary === 'undefined') return null;
        const TS = TimelineSummary;
        const merged = b.mergedSummaries || [];
        if (merged.length <= 2) return null;
        if (TS.timelineStats(b).summaries <= TS.getConfig(b).threshold / 2) return null;

        // 切不出集的期不进入，由调用方整期全文输出
        const older = [];
        const flat = [];
        merged.slice(0, -2).forEach((s, i) => {
            const parsed = TS.parseEpisodeBlocks(s.content, s.titleIndex);
            if (!parsed) return;
            older.push({ i, parsed, base: flat.length });
            flat.push(...parsed.episodes);
        });
        if (!older.length) return null;

        // 扫描文本 = 未总结剧情 + 未总结情报 + 调用方传入
        const scan = [
            ...(b.plotProgress || []).filter(p => !plotCoveredSet.has(p.id)).map(p => p.content || ''),
            ...(b.officialInfo || []).filter(e => !offCoveredSet.has(e.id)).map(e => e.content || ''),
            (opts && typeof opts.scan === 'string') ? opts.scan : '',
        ].join('\n');
        const sel = TS.selectTriggered(flat, scan);

        // 缺「一句话」行时取梗概首行前 40 字
        const _oneLine = (ep) => {
            if (ep.oneLine) return ep.oneLine;
            const ln = ep.full.split('\n').slice(1).map(l => l.trim())
                .find(l => l && !l.startsWith('・') && !/^一句话\s*[：:]/.test(l));
            if (!ln) return '';
            return [...ln].length > 40 ? [...ln].slice(0, 40).join('') + '…' : ln;
        };

        const out = new Map();
        older.forEach(({ i, parsed, base }) => {
            const parts = [];
            if (parsed.head) parts.push(parsed.head);
            let run = [];
            parsed.episodes.forEach((ep, k) => {
                if (sel.has(base + k)) {
                    if (run.length) { parts.push(run.join('\n')); run = []; }
                    parts.push(ep.full);
                } else {
                    run.push(`【${ep.title}】${_oneLine(ep)}`);
                }
            });
            if (run.length) parts.push(run.join('\n'));
            if (parsed.tail) parts.push(parsed.tail);
            out.set(i, parts.join('\n\n'));
        });
        return out;
    },
};
window.WorldContext = WorldContext;
