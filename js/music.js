// ═══════════════════════════════════════════════════════════
// Music Lab — v2.62.0 重构（放送局-centric）
// ═══════════════════════════════════════════════════════════
// 数据模型：
//   AppState.data.music = { songs: [...] }
//   song = { id, title, songType, plotId, relatedNpcIds[], userPrompt, scene(插曲的使用场面), singer(存放送局时用户填，不进提示词),
//            lyrics, stylePrompt, audioId,
//            stage: 'lyrics-pending' | 'lyrics-done' | 'style-pending' | 'style-done' | 'audio-pending' | 'done' | 'error',
//            error, savedToForumId, createdAt }
//   音频走 TTSEngine._audioStore (PerigeeAudio localforage)，audioId 前缀 'music:'
// ═══════════════════════════════════════════════════════════

const Music = {
    currentSongId: null,

    // 楽曲タイプ枚举
    // labelKey = UI 显示（跟随系统语言）；label = 固定日文，仅喂 AI 写歌 prompt（不随语言漂移）；
    // styleHint = AI 功能参数（英文 tag，不翻译）
    SONG_TYPES: [
        { value: 'op',           labelKey: 'music.type_op',           label: 'OP（オープニング）',   styleHint: 'Anime OP, Energetic, J-Pop, Female Vocal' },
        { value: 'ed',           labelKey: 'music.type_ed',           label: 'ED（エンディング）',   styleHint: 'Anime ED, Melancholic, Acoustic, J-Pop' },
        { value: 'insert',       labelKey: 'music.type_insert',       label: '挿入歌',                 styleHint: 'Insert Song, Emotional, Cinematic' },
        { value: 'diegetic',     labelKey: 'music.type_diegetic',     label: '劇中歌',                 styleHint: 'Diegetic Song, Live Performance, Vocal-forward' },
        { value: 'character',    labelKey: 'music.type_character',    label: 'キャラクターソング',     styleHint: 'Character Song, J-Pop, Personal' },
        { value: 'image',        labelKey: 'music.type_image',        label: 'イメージソング',         styleHint: 'Image Song, Atmospheric, Ambient' },
        { value: 'instrumental', labelKey: 'music.type_instrumental', label: '純音楽（BGM/サントラ）', styleHint: 'Instrumental, OST, Cinematic', isInstrumental: true },
        { value: 'theme',        labelKey: 'music.type_theme',        label: 'テーマソング',           styleHint: 'Anime Theme, Heroic, Cinematic' },
        { value: 'other',        labelKey: 'music.type_other',        label: 'その他',                 styleHint: '' }
    ],

    // 生成方式：只有 Suno（出歌词＋Suno 风格标签，用户复制到 Suno 使用）。MiniMax 的音乐模型已下线，不再提供。
    // 以前用 MiniMax 合成好的旧歌（有 audioId、stage 为 done）照旧能播；其余一律按 Suno 处理。
    _engineOf(song) {
        if (song && song.engine !== 'suno' && song.audioId && song.stage === 'done') return 'minimax';
        return 'suno';
    },

    // ─── 作词分两步（v2.297.0）─────────────────────────────────
    // 第一步「制作人」读作品资料，填一张很短的依頼書：只写感情和人，不写事件、名字、物件，也不替音乐人想比喻。
    // 第二步「音乐人」只看依頼書写词，看不到剧情和世界书——歌是写给所有人听的，和作品的联系由看过的人自己带来。
    // 两步的方针都只讲做法，不放任何现成歌词或具体作品当例子（例子会被模型原样搬进每首歌）。

    // 第一步：制作人按曲种决定「从作品里取哪一种感情」
    BRIEF_FOCUS: {
        op: '物語が始まる時点で、中心人物が抱えている問いや、困難に向かう姿勢。結末や後半で明らかになることから生まれる感情は選ばない。',
        ed: '本編が終わったあとに残る気持ち。静かに振り返る余韻か、表舞台の裏で続いている執着や代償か、作品に合う方を一つ。',
        insert: 'アンカーの回のある一瞬に、その場にいる人物の胸の内で起きていること。前後の経緯は含めない。',
        diegetic: '歌い手である人物が、自分の歌として人前で歌える範囲の気持ち。本人が聴衆に知られたくないことは含めない。',
        theme: '作品全体を通して最も深いところにある葛藤、または中心となる二人の関係の核。',
        character: 'その人物が騒ぎから離れて一人でいるときの素顔。人前で見せる顔と本音との差。',
        image: '作品や人物がまとっている空気。感情の核は淡くてよい。'
    },

    // 第一步的系统提示（制作人）。withVoice：角色歌/剧中歌多一栏说话方式；withStage：剧中歌再多一栏唱的场合
    _briefSystemPrompt(typeMeta, songType, hasTitle) {
        const withVoice = songType === 'character' || songType === 'diegetic';
        const withStage = songType === 'diegetic';
        const focus = this.BRIEF_FOCUS[songType] || '作品の中心にある感情を一つ。';
        const lines = [
            'あなたはアニメ作品の音楽プロデューサーです。外部のシンガーソングライターにタイアップ曲を依頼するための、短い依頼書を書きます。',
            '',
            'この曲は作品を観ていない人も聴きます。街で流れたとき、作品を知らない人が自分のことのように感じられる歌であることが、依頼の目的です。作品を観た人は、歌を聴けば自分で物語を重ねます。だから依頼書に書くのは「感情」と「人」だけです。',
            '',
            '下の作品資料はあなただけが読みます。音楽家には渡りません。音楽家が受け取るのは、あなたが書く依頼書だけです。',
            '',
            `[この曲で取り出すもの — ${typeMeta.label || songType}]`,
            focus,
            '',
            '[依頼書の書き方]',
            '- 作品を知らない人が読んでも、どの作品の話か分からない言葉だけで書く。人物名、組織や能力の名前、作中の用語、起きた出来事、場面、場所、作中に出てくる物は、依頼書のどこにも書かない。',
            '- 情景、小道具、比喩、モチーフは提案しない。何に喩えるかを決めるのは音楽家の仕事。',
            '- 感情は、誰もが一度は経験したことのある気持ちとして、ふだんの言葉で言い切る。あらすじや作品評の口調（「〜を描く」「〜の物語」「〜を乗り越えて」）にしない。',
            '- 各欄は短く。全体で 300 字以内。',
            '',
            '[出力形式 — この欄名と順番のまま、欄名のあとに内容を書く。ほかの文は書かない]',
            '感情の核：（一、二文。この歌が歌う、ただ一つの気持ちや心の矛盾）',
            '歌い手と相手：（一人称／相手の呼び方／二人の距離／いつの時点から語っているか）',
            '温度と流れ：（曲の始まりの気分 → 終わりの気分。明るさと速さの体感）'
        ];
        if (withVoice) lines.push('話し方：（歌い手の一人称、語尾や口調の特徴、人前での顔と一人のときの差。経歴や出来事は書かない）');
        if (withStage) lines.push('歌う場：（どのくらいの規模の場で、どんな聴き手に向けて歌われる曲か。それだけ）');
        lines.push('依頼者の希望：（下に [User Direction] があれば、その意図を上の書き方に従って言い直す。曲調や言葉づかいの指定はそのまま残す。なければ「なし」）');
        if (hasTitle) lines.push('', '曲のタイトルはすでに決まっています。タイトルは依頼書に書かなくてよい。');
        return lines.join('\n');
    },

    // 歌词的书写格式（给 Suno 用）。方括号＝结构和编曲指示，不会被唱；圆括号里的字会被当成和声唱出来。
    // 规则里不放具体的词当例子（会被原样搬进歌词）。
    LYRIC_FORMAT: [
        '[歌詞の書式 — この歌詞は Suno の歌詞欄にそのまま貼り付けられる]',
        '1. 角括弧 [ ] は構成と編曲の指示で、歌われない。各セクションの前に、英語で一行だけ置く。',
        '   - 使えるタグ：[Intro] [Verse 1] [Verse 2] [Pre-Chorus] [Chorus] [Instrumental Interlude] [Bridge] [Break] [Final Chorus] [Outro]。歌詞のいちばん最後は、必ず [End] だけの行で閉じる。',
        '   - [Intro] [Instrumental Interlude] [Bridge] [Outro] には、コロンのあとに楽器や歌い方の短い指示を英語で添えてよい（[タグ: 英語 2〜6 語] の形）。曲の温度に合う楽器を自分で選ぶ。',
        '   - 角括弧の中は英語だけ、短く。文章や日本語を入れると歌詞として歌われてしまう。',
        '2. 丸括弧 ( ) の中は、コーラスとして実際に歌われる。楽器の指示、ト書き、読みがな、訳は絶対に丸括弧に入れない。重ねて歌わせたい短い言葉があるときだけ、曲中に二、三か所まで使ってよい。',
        '3. 読み間違えられないための表記：',
        '   - 漢字に読みがなを添えない（漢字と仮名の両方が歌われる）。ルビ、注釈、原語の併記もしない。',
        '   - ふつうの言葉は漢字かな交じりのまま書く。読みが複数ある漢字や、本来と違う読ませ方をしたい言葉は、最初からひらがなで書く。',
        '   - 数はアラビア数字を使わず、かなか漢数字で書く。',
        '4. 長さ：歌詞本文は日本語 350〜750 字（角括弧の行は数えない）。セクション名のあとに歌詞の行を続け、説明は書かない。'
    ],

    // 第二步：音乐人的写词方针。common 常驻；按 songType 再拼一段（instrumental / other 只用 common）。
    LYRIC_CRAFT: {
        common: [
            '[作詞の方針]',
            '1. 誰の歌にもなるように書く：この曲は作品を観ていない人も聴く。作品名を伏せて街で流れても、聴いた人が自分のことだと感じられる歌にする。作品とのつながりは、観た人が自分で重ねるもの。歌詞の側から指し示さなくてよい。',
            '2. 言葉は自分の暮らしから選ぶ：依頼書にあるのは感情と人だけ。情景、物、比喩は、あなた自身の日常、季節や天気、身体の感覚の中から選ぶ。',
            '3. 感情を名指ししない：「悲しい」「運命」「絆」「奇跡」のような抽象語を連呼しない。感情は手触り・温度・光・音・距離といった具体的な感覚や情景に託す。ごく小さな身体感覚と大きな風景を並べ、その落差で感情の大きさを伝えるのも有効。',
            '4. 本音は遅らせる：最初から本音を叫ばない。情景、強がり、建前などから入り、曲が進むにつれて少しずつ崩し、最も切実な一行は終盤（Bridge や最後の Chorus の前後）まで取っておく。本音を言い切らず余韻で終える曲もあり得るので、曲の性格に合わせて選ぶ。',
            '5. 繰り返しで意味を変える：Chorus のフレーズは繰り返してよいが、Bridge を経た最後の Chorus では、同じ言葉（または一語だけ変えた言葉）が違う重さ・違う意味に聞こえるように組み立てる。',
            '6. 歌われる言葉として書く：Chorus の頭や伸ばす音には、母音が開いて伸びやかに歌える言葉を置く。言葉を詰める部分と、極端に減らして息の余白を残す部分の緩急をつける。英語フレーズは飾りにせず、日本語では言いにくい本音など、役割がある場合だけ使う。',
            '7. 比喩は少なく、育てる：一曲で使う比喩・モチーフは一つか二つに絞り、曲を通して変化させる。',
            '（セクションの対応：Verse＝Aメロ、Pre Chorus＝Bメロ、Chorus＝サビ、Bridge＝Cメロ）'
        ],
        op: [
            '[タイプ別：OP]',
            '- 立ち位置：物語の幕開けに鳴る曲。答えではなく、問いと熱量を打ち出す。',
            '- 手法：自分を取り巻く世界のノイズや視線、または困難に向かう姿勢から入る。Verse で状況、Pre Chorus で緊張を高め、Chorus でフックを解き放つ。歌うのは「何のために生きるのか、進むのか」。'
        ],
        ed: [
            '[タイプ別：ED]',
            '- 立ち位置：すべてが終わったあとに流れる曲。依頼書の「温度と流れ」に沿って、静かに振り返るか、表に出ない執着を見つめる。',
            '- 手法：1番と2番の間で、時間の経過や距離の変化を描く。最後の一行には、聴き終えた後も残る問いや含みのある言葉を置く。総括や教訓で締めない。'
        ],
        insert: [
            '[タイプ別：挿入歌]',
            '- 立ち位置：ある決定的な一瞬の最中に流れる曲。視点はその瞬間の中にいる人の内側。',
            '- 手法：前後の経緯は語らない。その瞬間に肌に触れている感覚と、胸の中で起きた衝動だけを拡大して書く。静かな独白のような Verse から、感情が開く Chorus へつなぐ。'
        ],
        diegetic: [
            '[タイプ別：劇中歌]',
            '- 立ち位置：歌い手本人が、自分の作品として人前で歌う曲。依頼書の「話し方」と「歌う場」に合わせ、その人が書きそうな言葉、その聴き手に届く距離感で書く。',
            '- 手法：聴き手がそのまま受け取れる一曲として成立させる。歌い手の個人的な思いは、本人が人前で歌える形に変えて滲ませる。'
        ],
        theme: [
            '[タイプ別：テーマソング]',
            '- 立ち位置：依頼書の「感情の核」に最も深く潜る曲。',
            '- 手法：曲全体を貫く一つの比喩の体系を作り、その変化で心の軌跡を表す。前半は抑制や反語、中盤で抑えきれなくなり、終盤ですべてを剥がした祈り・決意・告白へ向かう。抑えがあるから、最後に高まる。'
        ],
        character: [
            '[タイプ別：キャラクターソング]',
            '- 立ち位置：その人が一人で向き合う素顔。',
            '- 手法：依頼書の「話し方」にある口調、一人称、相手の呼び方を保つ。性格は説明せず、日常の小さな癖や、人や景色への接し方から浮かび上がらせる。人前で見せる顔と、ふと漏れる本音との差を描く。'
        ],
        image: [
            '[タイプ別：イメージソング]',
            '- 立ち位置：心象風景・色彩・空気感のスケッチ。',
            '- 手法：出来事や会話は追わない。色、光、温度、湿度、季節の匂いといった感覚的なイメージを重ねる。反復と余白を活かし、聴き手がその空気を吸い込むような曲にする。'
        ]
    },
    // 卡片渐变色池（Spotify 风格）
    _gradients: [
        'linear-gradient(135deg, #1DB954, #191414)',
        'linear-gradient(135deg, #e0245e, #1a1a2e)',
        'linear-gradient(135deg, #6366f1, #0f172a)',
        'linear-gradient(135deg, #f59e0b, #451a03)',
        'linear-gradient(135deg, #06b6d4, #164e63)',
        'linear-gradient(135deg, #ec4899, #831843)',
        'linear-gradient(135deg, #8b5cf6, #1e1b4b)',
        'linear-gradient(135deg, #14b8a6, #134e4a)',
    ],

    init() {
        // 一次性砍旧数据（v2.62.0 重构：lyricProjects 不再使用）
        if (AppState.data.lyricProjects !== undefined) {
            delete AppState.data.lyricProjects;
            Utils.saveData();
        }
        if (!AppState.data.music) AppState.data.music = { songs: [] };
        if (!Array.isArray(AppState.data.music.songs)) AppState.data.music.songs = [];
        this.renderSongList();
        this._showTwoStepNotice();
    },

    // 一次性说明（v2.297.1）：写词改成调用两次模型＋只保留 Suno。进音乐页时弹出，只有点「已阅读」才能关
    // （没有关闭键、点遮罩不关）。没点就离开的话，下次进来还会再弹。节点挂在音乐页里，离开这一屏时跟着隐藏。
    _showTwoStepNotice() {
        if (AppState.data.music.twoStepNoticeAck) return;
        if (document.getElementById('musicTwoStepNotice')) return;
        const host = document.getElementById('lyric-lab');
        if (!host) return;
        const node = document.createElement('div');
        node.id = 'musicTwoStepNotice';
        node.className = 'modal-overlay active';
        node.innerHTML = `
            <div class="modal-window" style="max-width: 440px;">
                <h3 style="margin-bottom: 14px;">${I18n.t('music.notice_title')}</h3>
                <ul style="margin: 0 0 18px; padding-left: 20px; font-size: 14px; line-height: 1.7; color: var(--text-primary);">
                    <li>${I18n.t('music.notice_twice')}</li>
                    <li>${I18n.t('music.notice_why')}</li>
                    <li>${I18n.t('music.notice_suno')}</li>
                </ul>
                <button class="glass-btn primary" style="width: 100%; font-size: 14px;" onclick="Music.ackTwoStepNotice()">${I18n.t('music.notice_ack')}</button>
            </div>`;
        host.appendChild(node);
    },

    ackTwoStepNotice() {
        AppState.data.music.twoStepNoticeAck = true;
        Utils.saveData();
        const node = document.getElementById('musicTwoStepNotice');
        if (node) node.remove();
    },

    _escHtml(s) {
        return Utils.escapeHtml(s); // 收口：转发权威实现（语义与原实现完全相同）
    },

    _getSongTypeLabel(value) {
        // UI 显示走 labelKey（跟随系统语言）；AI prompt 另用固定日文 label，互不影响
        const t = this.SONG_TYPES.find(t => t.value === value);
        return t ? I18n.t(t.labelKey, t.label) : (value || '');
    },

    _getStageBadge(stage) {
        const m = {
            'lyrics-pending': { key: 'music.stage_lyrics_pending', color: '#6366f1' },
            'lyrics-done':    { key: 'music.stage_lyrics_done',    color: '#0ea5e9' },
            'style-pending':  { key: 'music.stage_style_pending',  color: '#6366f1' },
            'style-done':     { key: 'music.stage_style_done',     color: '#0ea5e9' },
            'audio-pending':  { key: 'music.stage_audio_pending',  color: '#f59e0b' },
            'done':           { key: 'music.stage_done',           color: '#10b981' },
            'error':          { key: 'music.stage_error',          color: '#ef4444' }
        };
        const e = m[stage];
        return e ? { text: I18n.t(e.key), color: e.color } : { text: stage, color: '#666' };
    },

    // ─── 列表视图 ────────────────────────────────────────────
    renderSongList() {
        const container = document.getElementById('lyricContent');
        if (!container) return;
        const songs = AppState.data.music.songs || [];

        if (songs.length === 0) {
            container.innerHTML = `
                <div class="sp-empty" style="padding: 60px 20px; text-align: center;">
                    <div style="font-size: 48px; margin-bottom: 16px;">♪</div>
                    <div style="font-size: 16px; color: #b3b3b3;">${I18n.t('music.empty_title')}</div>
                    <div style="font-size: 13px; color: #666; margin-top: 6px;">${I18n.t('music.empty_hint')}</div>
                </div>
            `;
            return;
        }

        // 时间倒序
        const sorted = [...songs].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
        container.innerHTML = `
            <div style="padding: 16px;">
                <div class="sp-section-title" style="font-size: 14px; color: var(--text-secondary); margin-bottom: 12px;">${I18n.t('music.library')}</div>
                <div class="sp-playlist-grid">
                    ${sorted.map((song, i) => {
                        const grad = this._gradients[i % this._gradients.length];
                        const typeLabel = this._getSongTypeLabel(song.songType);
                        const badge = this._getStageBadge(song.stage);
                        const initial = (song.title || '?').slice(0, 2);
                        return `
                            <div class="sp-playlist-card" onclick="Music.openSong('${song.id}')" style="cursor: pointer;">
                                <div class="sp-playlist-cover" style="background: ${grad};">
                                    <span class="sp-cover-text">${this._escHtml(initial)}</span>
                                </div>
                                <div class="sp-playlist-name" style="font-size: 14px; font-weight: 600;">${this._escHtml(song.title || I18n.t('music.untitled'))}</div>
                                <div class="sp-playlist-meta" style="font-size: 11px; color: var(--text-secondary); opacity: 0.8;">${this._escHtml(typeLabel)}</div>
                                <div style="font-size: 10px; color: ${badge.color}; margin-top: 4px;">● ${badge.text}</div>
                            </div>
                        `;
                    }).join('')}
                </div>
            </div>
        `;
    },

    // ─── 创建弹窗 ────────────────────────────────────────────
    openCreateModal() {
        // 标题
        document.getElementById('musicTitle').value = '';
        // songType
        const typeSel = document.getElementById('musicSongType');
        typeSel.innerHTML = this.SONG_TYPES.map(t =>
            `<option value="${t.value}">${this._escHtml(this._getSongTypeLabel(t.value))}</option>`
        ).join('');
        // plotId
        const plotSel = document.getElementById('musicPlotId');
        const plots = AppState.data.broadcast?.plotProgress || [];
        plotSel.innerHTML = `<option value="">${this._escHtml(I18n.t('music.plot_none'))}</option>` + plots.map(p =>
            `<option value="${p.id}">${this._escHtml(p.title || I18n.t('music.untitled'))}</option>`
        ).join('');
        // 使用场面（只有插曲填）：存到歌上，存入放送局时一起带过去
        const sceneRow = document.getElementById('musicSceneRow');
        const sceneInput = document.getElementById('musicScene');
        if (sceneInput) sceneInput.value = '';
        const syncScene = () => { if (sceneRow) sceneRow.style.display = typeSel.value === 'insert' ? '' : 'none'; };
        typeSel.onchange = syncScene;
        syncScene();
        // userPrompt
        document.getElementById('musicUserPrompt').value = '';
        document.getElementById('musicCreateModal').classList.add('active');
    },

    closeCreateModal() {
        document.getElementById('musicCreateModal').classList.remove('active');
    },

    submitCreate() {
        const title = document.getElementById('musicTitle').value.trim();
        const songType = document.getElementById('musicSongType').value;
        const plotId = document.getElementById('musicPlotId').value || null;
        const userPrompt = document.getElementById('musicUserPrompt').value.trim();
        const scene = songType === 'insert' ? (document.getElementById('musicScene')?.value || '').trim() : '';

        const song = {
            id: Utils.generateId(),
            title, // 空字符串表示等 LLM 自动命名
            songType,
            engine: 'suno',
            plotId,
            userPrompt,
            scene,
            lyrics: '',
            stylePrompt: '',
            audioId: null,
            stage: 'lyrics-pending',
            error: null,
            savedToForumId: null,
            createdAt: Date.now()
        };
        AppState.data.music.songs.push(song);
        Utils.saveData();
        this.closeCreateModal();
        this.renderSongList();
        // 启动 pipeline（异步，不 await — UI 立即返回列表）
        // v2.307.0 起歌词写完直接接着出 Suno 风格标签（歌词本身已按 Suno 书式写好，中间不再停下来等确认）
        this._runPipeline(song.id);
    },

    // ─── Pipeline ────────────────────────────────────────────
    async _runPipeline(songId, opts = {}) {
        const fromStage = opts.fromStage || 'lyrics';
        const song = AppState.data.music.songs.find(s => s.id === songId);
        // 到曲风为止（音频在 Suno 那边做）
        const stopAfter = opts.stopAfter || 'style'; // 'lyrics' | 'style'
        try {
            if (fromStage === 'lyrics') {
                await this._generateLyrics(songId);
                if (stopAfter === 'lyrics') return;
                await this._generateStylePrompt(songId);
            } else if (fromStage === 'style') {
                await this._generateStylePrompt(songId);
            }
        } catch (e) {
            console.error('[Music pipeline]', e);
            this._setStage(songId, 'error', { error: e.message || String(e) });
            Utils.showToast(I18n.t('t.music_gen_failed', '生成失败：') + (e.message || e));
        }
    },

    _setStage(songId, stage, patch = {}) {
        const song = AppState.data.music.songs.find(s => s.id === songId);
        if (!song) return null;
        song.stage = stage;
        Object.assign(song, patch);
        Utils.saveData();
        // 列表 + 详情页同时刷新（如果在显示）
        this.renderSongList();
        if (this.currentSongId === songId) this._renderSongDetail(songId);
        return song;
    },

    // ─── Sprint 2: LLM 写歌词 ─────────────────────────────────
    async _generateLyrics(songId) {
        const song = AppState.data.music.songs.find(s => s.id === songId);
        if (!song) throw new Error('song not found');
        this._setStage(songId, 'lyrics-pending');

        const broadcast = AppState.data.broadcast || {};
        const plot = song.plotId ? (broadcast.plotProgress || []).find(p => p.id === song.plotId) : null;
        const wbIds = broadcast.worldBookIds && broadcast.worldBookIds.length
            ? broadcast.worldBookIds
            : (broadcast.worldBookId ? [broadcast.worldBookId] : []);
        const wbContext = this._buildWorldBookContext(wbIds);
        const typeMeta = this.SONG_TYPES.find(t => t.value === song.songType) || {};
        const isInstrumental = typeMeta.isInstrumental;
        const titleEmpty = !song.title;

        if (isInstrumental) {
            // 纯音乐不需要歌词内容
            const lyrics = '[Instrumental]';
            const patch = { lyrics };
            if (titleEmpty) patch.title = song.userPrompt ? song.userPrompt.slice(0, 30) : (typeMeta.label || I18n.t('music.untitled'));
            this._setStage(songId, 'lyrics-done', patch);
            return;
        }

        // ── 第一步：制作人读作品资料，写依頼書（只有这一步看得到剧情和世界书）──
        const briefParts = [this._briefSystemPrompt(typeMeta, song.songType, !titleEmpty), '', '[作品資料]'];
        if (broadcast.worldSetting) briefParts.push(`World Setting: ${broadcast.worldSetting}`);
        if (wbContext) briefParts.push(wbContext);
        const timelineContext = this._buildStoryTimelineContext();
        if (timelineContext) briefParts.push(timelineContext);
        if (plot) {
            briefParts.push('');
            briefParts.push(`[Anchor Episode] この曲が流れる位置：「${plot.title || ''}」（上のタイムラインの中の一話）。その時点に立って考える。`);
        }
        if (song.scene) {
            briefParts.push('');
            briefParts.push(`[Scene] この曲が流れる場面：${song.scene}`);
        }
        if (song.userPrompt) {
            briefParts.push('');
            briefParts.push('[User Direction]');
            briefParts.push(song.userPrompt);
        }
        const brief = (await Utils.callChatAPI(
            [{ role: 'user', content: `${typeMeta.label || song.songType}の依頼書を書いてください。` }],
            briefParts.join('\n')
        )).trim();
        if (!brief) throw new Error('歌词生成结果为空');

        // ── 第二步：音乐人只看依頼書写词（不注入世界观、世界书、时间线、用户原话）──
        const sysParts = [
            'あなたは、アニメのタイアップ曲を依頼された J-POP のシンガーソングライターです。下の依頼書だけをもとに、自分の歌として歌詞を書きます。',
            '',
            ...this.LYRIC_FORMAT,
            ''
        ];

        if (titleEmpty) {
            sysParts.push('IMPORTANT — Output two parts in this exact format:');
            sysParts.push('Line 1: `TITLE: <自然な日本語の楽曲タイトル>`');
            sysParts.push('Line 2 onward: the lyrics with section tags.');
            sysParts.push('Pick a title that fits the song mood and content. Do NOT use placeholders.');
            sysParts.push('');
        }

        sysParts.push('[依頼書]');
        sysParts.push(`曲種：${typeMeta.label || song.songType}`);
        if (!titleEmpty) sysParts.push(`タイトル：${song.title}`);
        sysParts.push(brief);
        sysParts.push('');
        sysParts.push(...this.LYRIC_CRAFT.common);
        const typeCraft = this.LYRIC_CRAFT[song.songType];
        if (typeCraft) {
            sysParts.push('');
            sysParts.push(...typeCraft);
        }
        sysParts.push('');
        sysParts.push('Write lyrics in Japanese (a short English phrase is fine where it has a role). Square-bracket lines stay in English. Output ONLY the requested format — no preface, no commentary.');

        const systemPrompt = sysParts.join('\n');
        const userMsg = titleEmpty
            ? `この楽曲タイプ（${typeMeta.label || song.songType}）にふさわしいタイトルと歌詞を書いてください。`
            : `タイトル「${song.title}」の歌詞を書いてください。`;
        const raw = (await Utils.callChatAPI([{ role: 'user', content: userMsg }], systemPrompt)).trim();
        if (!raw) throw new Error('歌词生成结果为空');

        // 解析 TITLE 行（仅当 title 为空时）
        const patch = {};
        let lyrics = raw;
        if (titleEmpty) {
            const m = raw.match(/^[\s*#]*TITLE\s*[:：]\s*(.+?)\s*$/im);
            if (m) {
                patch.title = m[1].replace(/^["'`「『]+|["'`」』]+$/g, '').trim().slice(0, 60);
                lyrics = raw.replace(/^[\s*#]*TITLE\s*[:：].+\n?/im, '').trim();
            } else {
                // LLM 没遵守格式：用 userPrompt 截断 / 类型 fallback
                patch.title = song.userPrompt ? song.userPrompt.slice(0, 30) : (typeMeta.label || I18n.t('music.untitled'));
            }
        }
        patch.lyrics = lyrics;
        patch.lyricsTranslation = '';
        patch.savedToForumId = null;   // 歌词换了：新版本可以重新存入放送局（旧条目留着，用户自己决定删不删）
        patch.brief = brief;   // 这首歌的依頼書（重写歌词时会重新生成）
        this._setStage(songId, 'lyrics-done', patch);
    },

    _buildWorldBookContext(wbIds) {
        if (!wbIds || wbIds.length === 0) return '';
        const books = AppState.data.worldBooks || [];
        const lines = [];
        for (const id of wbIds) {
            const book = books.find(b => b.id === id);
            if (!book) continue;
            const entries = (book.entries || []).filter(e => e.enabled !== false).slice(0, 6);
            if (entries.length === 0) continue;
            lines.push(`[World Book — ${book.name}]`);
            entries.forEach(e => lines.push(`${e.title}: ${(e.content || '').slice(0, 300)}`));
        }
        return lines.join('\n');
    },

    // 完整剧情时间线 — 给 AI 看整个 arc 的素材池
    // 优先用 mergedSummaries / plotSummaries（已 LLM 压缩的旧剧情）+ 未被覆盖的 plotProgress 完整内容
    _buildStoryTimelineContext() {
        const broadcast = AppState.data.broadcast || {};
        const plots = broadcast.plotProgress || [];
        const mergedSums = broadcast.mergedSummaries || [];
        const plotSums = broadcast.plotSummaries || [];

        if (plots.length === 0 && mergedSums.length === 0 && plotSums.length === 0) return '';

        // 收集已被合并总结覆盖的 plot ID（避免与原文重复注入）
        const coveredPlotIds = new Set([
            ...mergedSums.flatMap(s => s.coveredPlotIds || []),
            ...plotSums.flatMap(s => s.coveredIds || [])
        ]);

        const lines = ['[Story Timeline — entire arc, all material available for the song]'];

        // 1. 旧剧情合并总结（按时间序）
        mergedSums.forEach(s => {
            if (s?.summary) {
                const titles = (s.titleIndex || []).slice(0, 5).join('、');
                lines.push(`[Earlier arc${titles ? ` — ${titles}` : ''}] ${String(s.summary).slice(0, 600)}`);
            }
        });
        // 2. 单条 plot 总结（不与 mergedSummaries 重复）
        const mergedCoveredPlotIds = new Set(mergedSums.flatMap(s => s.coveredPlotIds || []));
        plotSums.forEach(s => {
            if (!s?.summary) return;
            const ids = s.coveredIds || [];
            if (ids.some(id => mergedCoveredPlotIds.has(id))) return;
            lines.push(`[Plot summary] ${String(s.summary).slice(0, 400)}`);
        });
        // 3. 未被任何总结覆盖的 plot — 完整保留（截断到 500 字符）
        plots.forEach((p, i) => {
            if (coveredPlotIds.has(p.id)) return;
            const idx = i + 1;
            const title = p.title || '無題';
            const content = (p.content || '').slice(0, 500);
            lines.push(`[ep${idx}] ${title}${content ? ' — ' + content : ''}`);
        });

        return lines.join('\n');
    },

    // ─── Sprint 3: LLM 写 style prompt ───────────────────────
    async _generateStylePrompt(songId) {
        const song = AppState.data.music.songs.find(s => s.id === songId);
        if (!song) throw new Error('song not found');
        this._setStage(songId, 'style-pending');

        const typeMeta = this.SONG_TYPES.find(t => t.value === song.songType) || {};
        const broadcast = AppState.data.broadcast || {};
        const plot = song.plotId ? (broadcast.plotProgress || []).find(p => p.id === song.plotId) : null;

        const systemPrompt = this._sunoStyleSystemPrompt(!!typeMeta.isInstrumental);

        const userParts = [
            `Song type: ${typeMeta.label || song.songType}`,
            `Default hint: ${typeMeta.styleHint || ''}`,
            `Title: ${song.title}`
        ];
        // 曲子的冷暖和走向：有依頼書就用里面的「温度と流れ」（和歌词同一个出处）；
        // 没有依頼書的（纯音乐、旧歌）才退回用关联剧情的气氛
        const temperature = (song.brief || '').split('\n').find(l => /^\s*温度と流れ/.test(l));
        if (temperature) userParts.push(`Temperature and flow: ${temperature.replace(/^\s*温度と流れ\s*[:：]\s*/, '')}`);
        else if (plot) userParts.push(`Linked plot tone: ${(plot.title || '')} — ${(plot.content || '').slice(0, 300)}`);
        if (song.userPrompt) userParts.push(`User direction: ${song.userPrompt}`);
        if (song.lyrics && !typeMeta.isInstrumental) {
            const cues = song.lyrics.split('\n').map(l => l.trim()).filter(l => /^\[[^\]]*:[^\]]*\]$/.test(l));
            if (cues.length) userParts.push(`Section cues in the lyrics: ${cues.join(' ')}`);
            userParts.push(`Lyrics excerpt:\n${song.lyrics.slice(0, 400)}`);
        }

        const messages = [{ role: 'user', content: userParts.join('\n') }];
        let stylePrompt = (await Utils.callChatAPI(messages, systemPrompt)).trim();
        // 防御：如果模型不听话输出多行/句子，截断到第一行 + 去掉句号/引号
        stylePrompt = stylePrompt.split('\n')[0].replace(/^["'`「『]+|["'`」』]+$/g, '').trim();
        if (!stylePrompt) throw new Error('style prompt 生成结果为空');

        this._setStage(songId, 'style-done', { stylePrompt });
    },

    // Suno「Style of Music」栏的生成提示（v2.298.0 按 Suno 现行版本重写）。
    // 只写整首歌的声音；某一段的乐器进出（比如前奏）写在歌词栏的 [Intro: ...] 里，不写在这里。
    _sunoStyleSystemPrompt(isInstrumental) {
        return `You are a Japanese music producer writing the "Style of Music" field for Suno (Custom Mode).

OUTPUT FORMAT — strict:
- ONE line of comma-separated English sonic descriptors, 200-400 characters in total.
- No line breaks, no explanation, no quotation marks.
- Never write the name of a real artist, band, composer or franchise: Suno rejects them. If the inputs name one as a reference, translate what makes their sound recognisable (groove, vocal timbre, guitar or synth tone, mix) into plain musical terms.
- Describe only what is present. Do not write negatives such as "no drums": naming an instrument tends to summon it.
- No story, no lyrics content, no quality buzzwords.

COVER THESE SIX LAYERS IN THIS ORDER (the first words carry the most weight):
1. Scene and genre fusion — anchor it as Japanese music (J-Pop / J-Rock / anime-song context) unless the inputs say otherwise, then the specific blend.
2. Tempo and groove — an approximate BPM and the rhythmic feel.
3. ${isInstrumental
            ? 'Write "Instrumental, no vocals" here.'
            : 'Vocal — gender, register, texture (breath, grit, clarity) and delivery.'}
4. Core instruments — three to five, each with a tone adjective.
5. Mix and space — how close or wide, dry or reverberant, it sounds. Add tape, vinyl or lo-fi noise only when the song is explicitly retro or lo-fi.
6. Dynamic arc — how the energy moves across the whole song, in a few words.

The song's "temperature and flow" and any [Intro: ...] / [Bridge: ...] cues in the lyrics are given below: stay consistent with them, but do not repeat section-level cues here.

Now produce the single style line. Do NOT echo the inputs.`;
    },

    // 歌词翻译：点了才生成，存在 song.lyricsTranslation；日文界面不提供
    _translationTarget() {
        const lang = (typeof I18n !== 'undefined' && I18n.currentLang) || 'zh';
        if (lang === 'ja') return null;
        return lang === 'en' ? 'English' : 'Simplified Chinese';
    },

    async translateLyrics(songId) {
        const song = AppState.data.music.songs.find(s => s.id === songId);
        const target = this._translationTarget();
        if (!song || !song.lyrics || !target) return;
        await Utils.withLock(`music-tl:${songId}`, async () => {
            if (this.currentSongId === songId) this._renderSongDetail(songId); // 按钮进入「翻译中」
            try {
                const systemPrompt = [
                    `Translate the Japanese song lyrics below into ${target}.`,
                    '- Keep every square-bracketed line (section tags and arrangement cues such as [Chorus] or [Intro: ...], and the final [End]) exactly as written, in English, on its own line.',
                    '- Keep the line breaks one-to-one with the original: one translated line per original line.',
                    '- Translate the meaning naturally as lyrics; keep English lines as they are.',
                    '- Output ONLY the translation, no preface, no notes.'
                ].join('\n');
                const tl = (await Utils.callChatAPI([{ role: 'user', content: song.lyrics }], systemPrompt)).trim();
                if (!tl) throw new Error('empty');
                song.lyricsTranslation = tl;
                this._tlOpenId = songId;
                Utils.saveData();
            } catch (e) {
                console.warn('[Music] translate failed', e);
                Utils.showToast(I18n.t('music.tl_failed'));
            }
        });
        if (this.currentSongId === songId) this._renderSongDetail(songId);
    },

    async copyForSuno(songId, field) {
        const song = AppState.data.music.songs.find(s => s.id === songId);
        if (!song) return;
        const text = field === 'style' ? song.stylePrompt : song.lyrics;
        if (!text) return;
        try {
            await navigator.clipboard.writeText(text);
            Utils.showToast(I18n.t('music.copied'));
        } catch (e) {
            Utils.showToast(I18n.t('music.copy_failed'));
        }
    },

    // ─── 详情视图 ────────────────────────────────────────────
    openSong(songId) {
        this.currentSongId = songId;
        this._renderSongDetail(songId);
    },

    backToList() {
        this.currentSongId = null;
        this.renderSongList();
    },

    _renderSongDetail(songId) {
        const song = AppState.data.music.songs.find(s => s.id === songId);
        const container = document.getElementById('lyricContent');
        if (!song || !container) return;
        const typeLabel = this._getSongTypeLabel(song.songType);
        const badge = this._getStageBadge(song.stage);
        const broadcast = AppState.data.broadcast || {};
        const plot = song.plotId ? (broadcast.plotProgress || []).find(p => p.id === song.plotId) : null;
        const hasAudio = !!song.audioId && song.stage === 'done';
        // 阶段判定：歌词写完等用户确认（无 audioId）/ 已成品（done/error）/ 跑步中
        const isLyricsConfirmStage = song.stage === 'lyrics-done' && !song.audioId;
        const isSuno = this._engineOf(song) === 'suno';
        const isFinalStage = isSuno ? ['style-done', 'error'].includes(song.stage) : ['done', 'error'].includes(song.stage);
        const isInstrumental = !!(this.SONG_TYPES.find(t => t.value === song.songType) || {}).isInstrumental;
        const badgeText = isSuno && song.stage === 'style-done' ? I18n.t('music.stage_suno_ready') : badge.text;
        const tlTarget = this._translationTarget();
        const tlBusy = Utils.isLocked(`music-tl:${song.id}`);
        const tlOpen = this._tlOpenId === song.id;
        this._tlOpenId = null;
        // 存过放送局、且那条情报还在（用户在放送局删掉后可以重新存）
        const isSavedToBroadcast = !!song.savedToForumId
            && (AppState.data.broadcast?.officialInfo || []).some(e => e.id === song.savedToForumId);

        container.innerHTML = `
            <div style="padding: 16px; max-width: 720px; margin: 0 auto;">
                <button onclick="Music.backToList()" class="glass-btn" style="margin-bottom: 14px; font-size: 13px;">‹ ${I18n.t('music.back')}</button>

                <div style="margin-bottom: 18px;">
                    <h2 style="margin: 0 0 6px 0; font-size: 22px;">${this._escHtml(song.title)}</h2>
                    <div style="font-size: 13px; color: var(--text-secondary); margin-bottom: 6px;">${this._escHtml(typeLabel)}${plot ? ' ・ ' + this._escHtml(plot.title || '') : ''}</div>
                    <div style="display: inline-block; font-size: 12px; padding: 3px 10px; border-radius: 12px; background: ${badge.color}1a; color: ${badge.color}; font-weight: 600;">${badgeText}</div>
                    ${song.error ? `<div style="margin-top: 8px; font-size: 12px; color: #ef4444;">${I18n.t('music.error_detail')}：${this._escHtml(song.error)}</div>` : ''}
                </div>

                ${hasAudio ? `
                    <div style="margin-bottom: 18px; padding: 14px; background: var(--bg-card); border-radius: 12px; border: 1px solid var(--border-light);">
                        <div style="font-size: 13px; color: var(--text-secondary); margin-bottom: 8px;">${I18n.t('music.section_audio')}</div>
                        <audio id="musicAudioEl-${song.id}" controls style="width: 100%;" preload="none"></audio>
                    </div>
                ` : ''}

                ${song.stylePrompt ? `
                    <div style="margin-bottom: 16px;">
                        <div style="font-size: 13px; color: var(--text-secondary); margin-bottom: 4px;">${I18n.t('music.section_style')}</div>
                        <div style="padding: 10px 12px; background: var(--bg-card); border-radius: 8px; font-size: 13px; font-family: ui-monospace, monospace; line-height: 1.5;">${this._escHtml(song.stylePrompt)}</div>
                    </div>
                ` : ''}

                ${isSuno && isFinalStage && song.stylePrompt ? `
                    <div style="display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 16px;">
                        <button onclick="Music.copyForSuno('${song.id}', 'style')" class="glass-btn primary" style="font-size: 13px;">${I18n.t('music.btn_copy_style')}</button>
                        ${!isInstrumental && song.lyrics ? `<button onclick="Music.copyForSuno('${song.id}', 'lyrics')" class="glass-btn primary" style="font-size: 13px;">${I18n.t('music.btn_copy_lyrics')}</button>` : ''}
                        ${!isInstrumental && song.lyrics ? (isSavedToBroadcast
                            ? `<button class="glass-btn" style="font-size: 13px;" disabled>${I18n.t('music.saved_to_broadcast')}</button>`
                            : `<button onclick="Music.saveToBroadcast('${song.id}')" class="glass-btn" style="font-size: 13px;">${I18n.t('music.btn_save_to_broadcast')}</button>`) : ''}
                    </div>
                ` : ''}

                ${song.lyrics ? `
                    <div style="margin-bottom: 16px;">
                        <div style="font-size: 13px; color: var(--text-secondary); margin-bottom: 4px;">${I18n.t('music.section_lyrics')}</div>
                        <pre style="white-space: pre-wrap; padding: 14px; background: var(--bg-card); border-radius: 10px; font-size: 13px; line-height: 1.7; font-family: inherit; margin: 0;">${this._escHtml(song.lyrics)}</pre>
                        ${!isInstrumental && tlTarget ? (song.lyricsTranslation ? `
                            <details${tlOpen ? ' open' : ''} style="margin-top: 8px;">
                                <summary style="font-size: 12px; color: var(--text-secondary); cursor: pointer;">${I18n.t('music.tl_show')}</summary>
                                <pre style="white-space: pre-wrap; padding: 14px; margin: 6px 0 0 0; background: var(--bg-card); border-radius: 10px; font-size: 13px; line-height: 1.7; font-family: inherit; color: var(--text-secondary);">${this._escHtml(song.lyricsTranslation)}</pre>
                            </details>
                        ` : `
                            <button onclick="Music.translateLyrics('${song.id}')" class="glass-btn" style="font-size: 12px; margin-top: 8px;"${tlBusy ? ' disabled' : ''}>${I18n.t(tlBusy ? 'music.tl_loading' : 'music.tl_show')}</button>
                        `) : ''}
                    </div>
                ` : ''}

                ${song.userPrompt ? `
                    <div style="margin-bottom: 16px; font-size: 12px; color: var(--text-secondary); opacity: 0.8;">
                        ${I18n.t('music.label_user_direction')}：${this._escHtml(song.userPrompt)}
                    </div>
                ` : ''}

                <div style="display: flex; gap: 8px; flex-wrap: wrap; margin-top: 18px;">
                    ${isLyricsConfirmStage ? `
                        <button onclick="Music.confirmGenerate('${song.id}')" class="glass-btn primary" style="font-size: 13px;">${I18n.t(isSuno ? 'music.btn_confirm_gen_suno' : 'music.btn_confirm_gen')}</button>
                        <button onclick="Music.regenerateLyricsOnly('${song.id}')" class="glass-btn" style="font-size: 12px;">${I18n.t('music.btn_rewrite_lyrics')}</button>
                    ` : ''}
                    ${isFinalStage ? `
                        <button onclick="Music.regenerate('${song.id}', 'lyrics')" class="glass-btn" style="font-size: 12px;">${I18n.t('music.btn_regen_lyrics')}</button>
                        <button onclick="Music.regenerate('${song.id}', 'style')"  class="glass-btn" style="font-size: 12px;">${I18n.t(isSuno ? 'music.btn_regen_style_suno' : 'music.btn_regen_style')}</button>
                    ` : ''}
                    <button onclick="Music.deleteSong('${song.id}')" class="glass-btn" style="font-size: 12px; color: #ef4444; border-color: #ef4444;">${I18n.t('music.btn_delete')}</button>
                </div>
            </div>
        `;

        if (hasAudio) this._attachAudio(song);
    },

    async _attachAudio(song) {
        if (typeof TTSEngine === 'undefined') return;
        try {
            const blob = await TTSEngine.getAudio(song.audioId);
            if (!blob) return;
            const el = document.getElementById(`musicAudioEl-${song.id}`);
            if (!el) return;
            const url = URL.createObjectURL(blob);
            el.src = url;
            // 加入全局音频协调（与 widget / 放送局 / TTS / LINE voice 互斥）
            if (window.AudioCoordinator) AudioCoordinator.register(el);
            // 释放策略：组件卸载时浏览器自动 GC，blob URL 不主动 revoke 以便重复播放
        } catch (e) {
            console.warn('[Music] attach audio failed', e);
        }
    },

    regenerate(songId, fromStage) {
        const song = AppState.data.music.songs.find(s => s.id === songId);
        if (!song) return;
        const confirmKey = fromStage === 'lyrics' ? 'music.confirm_regen_lyrics' : 'music.confirm_regen_style';
        if (!confirm(I18n.t(confirmKey, { title: song.title }))) return;
        this._runPipeline(songId, { fromStage });
    },

    // 满意的歌词存进放送局的官方情报（公告类：主题曲/角色歌公开）。歌词原文照存，只去掉方括号的编曲指示行
    // 先弹一个小框：演唱者由用户自己填（真实歌手名只进放送局，永远不进任何写词/曲风提示词）；插曲顺便确认使用场面
    saveToBroadcast(songId) {
        const song = AppState.data.music.songs.find(s => s.id === songId);
        if (!song || !song.lyrics) return;
        const list = AppState.data.broadcast?.officialInfo;
        if (song.savedToForumId && (list || []).some(e => e.id === song.savedToForumId)) {
            Utils.showToast(I18n.t('music.saved_to_broadcast'));
            return;
        }
        const host = document.getElementById('lyric-lab') || document.body;
        document.getElementById('musicSaveBcModal')?.remove();
        const isInsert = song.songType === 'insert';
        const node = document.createElement('div');
        node.id = 'musicSaveBcModal';
        node.className = 'modal-overlay active';
        node.innerHTML = `
            <div class="modal-window" style="max-width: 440px;">
                <h3 style="margin-bottom: 14px;">${I18n.t('music.save_bc_title')}</h3>
                <label style="display: block; font-size: 13px; color: var(--text-secondary); margin-bottom: 4px;">${I18n.t('music.field_singer')} <span style="font-weight: 400; opacity: 0.7;">${I18n.t('music.optional')}</span></label>
                <input type="text" id="musicSaveBcSinger" style="width: 100%; margin-bottom: 4px;" value="${this._escHtml(song.singer || '')}">
                <div style="font-size: 12px; color: var(--text-secondary); opacity: 0.75; margin-bottom: 12px; line-height: 1.6;">${I18n.t('music.singer_hint')}</div>
                ${isInsert ? `
                    <label style="display: block; font-size: 13px; color: var(--text-secondary); margin-bottom: 4px;">${I18n.t('music.field_scene')} <span style="font-weight: 400; opacity: 0.7;">${I18n.t('music.optional')}</span></label>
                    <input type="text" id="musicSaveBcScene" style="width: 100%; margin-bottom: 12px;" value="${this._escHtml(song.scene || '')}" placeholder="${this._escHtml(I18n.t('music.scene_placeholder'))}">
                ` : ''}
                <div class="modal-actions">
                    <button class="glass-btn" onclick="document.getElementById('musicSaveBcModal')?.remove()">${I18n.t('music.cancel')}</button>
                    <button class="glass-btn primary" onclick="Music._confirmSaveToBroadcast('${song.id}')">${I18n.t('music.btn_save_to_broadcast')}</button>
                </div>
            </div>`;
        host.appendChild(node);
    },

    _confirmSaveToBroadcast(songId) {
        const singer = (document.getElementById('musicSaveBcSinger')?.value || '').trim();
        const sceneEl = document.getElementById('musicSaveBcScene');
        const scene = sceneEl ? sceneEl.value.trim() : null;
        document.getElementById('musicSaveBcModal')?.remove();
        this._doSaveToBroadcast(songId, singer, scene);
    },

    _doSaveToBroadcast(songId, singer, scene) {
        const song = AppState.data.music.songs.find(s => s.id === songId);
        if (!song || !song.lyrics) return;
        if (song.savedToForumId && (AppState.data.broadcast?.officialInfo || []).some(e => e.id === song.savedToForumId)) return;
        song.singer = singer || '';
        if (scene !== null && scene !== undefined) song.scene = scene;
        if (!AppState.data.broadcast) return;
        if (!AppState.data.broadcast.officialInfo) AppState.data.broadcast.officialInfo = [];
        const typeMeta = this.SONG_TYPES.find(t => t.value === song.songType) || {};
        const typeLabel = (typeMeta.label || '').replace(/（.*）$/, '');
        const lyricsText = song.lyrics.split('\n')
            .filter(l => !/^\s*\[[^\]]*\]\s*$/.test(l))
            .join('\n').replace(/\n{3,}/g, '\n\n').trim();
        const entry = {
            id: Utils.generateId(),
            category: 'announcement',
            title: `${typeLabel ? typeLabel + '「' : '「'}${song.title || ''}」歌詞公開`,
            content: [
                typeLabel ? `楽曲種別：${typeLabel}` : '',
                `曲名：${song.title || ''}`,
                song.singer ? `歌唱：${song.singer}` : '',
                song.songType === 'insert' && song.scene ? `使用場面：${song.scene}` : ''
            ].filter(Boolean).join('\n') + `\n\n${lyricsText}`,
            afterPlotId: song.plotId || null,
            timestamp: Date.now(),
            sourceNpcIds: [],
            sourceNpcId: null,
            pendingRelease: false
        };
        AppState.data.broadcast.officialInfo.push(entry);
        song.savedToForumId = entry.id;
        Utils.saveData();
        if (typeof Forum !== 'undefined') Forum.renderOfficialInfoList?.();
        Utils.showToast(I18n.t('music.toast_saved_to_broadcast'));
        if (this.currentSongId === songId) this._renderSongDetail(songId);
    },

    // 首次确认歌词后启动 style+audio（无需 confirm 弹窗，按钮本身就是确认）
    confirmGenerate(songId) {
        this._runPipeline(songId, { fromStage: 'style' });
    },

    // 歌词阶段不满意，重写歌词、停在 lyrics-done 等下一次确认
    regenerateLyricsOnly(songId) {
        this._runPipeline(songId, { fromStage: 'lyrics', stopAfter: 'lyrics' });
    },

    async deleteSong(songId) {
        const song = AppState.data.music.songs.find(s => s.id === songId);
        if (!song) return;
        if (!confirm(I18n.t('music.confirm_delete', { title: song.title }))) return;
        // 删音频 blob
        if (song.audioId && typeof TTSEngine !== 'undefined') {
            try { await TTSEngine.removeAudio(song.audioId); } catch (e) { console.warn('[Music] remove audio failed', e); }
        }
        AppState.data.music.songs = AppState.data.music.songs.filter(s => s.id !== songId);
        Utils.saveData();
        this.backToList();
        Utils.showToast(I18n.t('t.music_deleted', '削除しました'));
    }
};
