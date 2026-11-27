// 系统栏跟色：让安卓 Chrome「安装到桌面」后的系统状态栏/手势条颜色，跟着屏幕最顶上那一条实际显示的颜色走。
// 做法：看视口顶边中点那一列从上到下叠着哪些元素，把它们的背景色（壁纸图则取顶部一条的平均色）
// 按透明度叠出一个颜色，写进 <meta name="theme-color">。换主题、换壁纸、进出应用、弹出遮罩都会重算。
// iOS 主屏应用不读这个 meta，那边无变化。
const SystemBar = {
    FALLBACK: '#fbfbfa',     // 与 manifest background_color 同色
    _meta: null,
    _last: '',
    _pending: false,
    _imgCache: new Map(),    // 图片地址 → [r,g,b] | null（取色失败）| Promise（取色中）

    init() {
        this._meta = document.querySelector('meta[name="theme-color"]');
        if (!this._meta || typeof document.elementsFromPoint !== 'function') return;
        const kick = () => this.schedule();
        // 进出应用/弹层=class 变化，换壁纸=内联 style 变化，动态插入的页面=childList
        new MutationObserver(kick).observe(document.body, {
            subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'style']
        });
        // 换主题/字体/宽视口舞台都挂在 <html> 上
        new MutationObserver(kick).observe(document.documentElement, {
            attributes: true, attributeFilter: ['data-theme', 'class']
        });
        window.addEventListener('resize', kick);
        window.addEventListener('load', kick);
        document.addEventListener('visibilitychange', kick);
        this.schedule();
    },

    // 节流：一轮变化算两次——马上一次（跟手），进场动画（0.3s）落定后再一次（取准）
    schedule() {
        if (this._pending) return;
        this._pending = true;
        setTimeout(() => this.update(), 60);
        setTimeout(() => { this._pending = false; this.update(); }, 460);
    },

    update() {
        if (document.hidden || !this._meta) return;
        let rgb;
        try { rgb = this._sample(); } catch (e) { return; }
        if (!rgb) return;
        const hex = '#' + rgb.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
        if (hex === this._last) return;
        this._last = hex;
        this._meta.setAttribute('content', hex);
    },

    // 顶边中点往下叠的所有图层，从最上层开始合成，直到遇到不透明的一层
    _sample() {
        const x = Math.floor(window.innerWidth / 2);
        const stack = document.elementsFromPoint(x, 2);
        const layers = []; // 从上到下：[r,g,b,a]
        let opaque = false;
        for (const el of stack) {
            const layer = this._layerOf(el);
            if (!layer) continue;
            layers.push(layer);
            if (layer[3] >= 0.99) { opaque = true; break; }
        }
        if (!opaque) layers.push([...this._parseColor(this.FALLBACK), 1]);
        let out = layers[layers.length - 1].slice(0, 3);
        for (let i = layers.length - 2; i >= 0; i--) {
            const [r, g, b, a] = layers[i];
            out = [r * a + out[0] * (1 - a), g * a + out[1] * (1 - a), b * a + out[2] * (1 - a)];
        }
        return out;
    },

    // 一个元素贡献的颜色：背景图（取顶部平均色）> 背景色 > 渐变的第一个颜色；都没有则透明
    _layerOf(el) {
        const cs = getComputedStyle(el);
        const img = cs.backgroundImage;
        if (img && img !== 'none') {
            const m = img.match(/url\((["']?)(.*?)\1\)/);
            if (m) {
                const c = this._imageColor(m[2]);
                if (c) return [...c, 1];
            }
        }
        const bg = this._parseColor(cs.backgroundColor);
        if (bg && bg[3] > 0.01) return bg;
        if (img && img !== 'none' && img.indexOf('gradient') !== -1) {
            const m = img.match(/rgba?\([^)]+\)/);
            const c = m && this._parseColor(m[0]);
            if (c && c[3] > 0.01) return c;
        }
        return null;
    },

    _parseColor(str) {
        if (!str) return null;
        if (str[0] === '#') {
            const n = parseInt(str.slice(1), 16);
            return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 1];
        }
        const m = str.match(/rgba?\(([^)]+)\)/);
        if (!m) return null;
        const p = m[1].split(/[\s,\/]+/).filter(Boolean).map(parseFloat);
        if (p.length < 3 || p.some(isNaN)) return null;
        return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1];
    },

    // 壁纸图取色：缩到 32×32 后平均最上面 4 行。异步——第一次返回 null（先用下面的图层顶着），取到后重算一次。
    // 外链图不给跨域读像素时取色失败，记 null，以后一直用下面图层的颜色。
    _imageColor(url) {
        const hit = this._imgCache.get(url);
        if (hit !== undefined) return Array.isArray(hit) ? hit : null;
        if (this._imgCache.size > 12) this._imgCache.clear();
        const img = new Image();
        if (!/^(data|blob):/.test(url)) img.crossOrigin = 'anonymous';
        const p = new Promise(resolve => {
            img.onload = () => {
                try {
                    const S = 32, ROWS = 4;
                    const cv = document.createElement('canvas');
                    cv.width = S; cv.height = S;
                    const ctx = cv.getContext('2d', { willReadFrequently: true });
                    ctx.drawImage(img, 0, 0, S, S);
                    const d = ctx.getImageData(0, 0, S, ROWS).data;
                    let r = 0, g = 0, b = 0, n = 0;
                    for (let i = 0; i < d.length; i += 4) {
                        const a = d[i + 3] / 255;
                        r += d[i] * a; g += d[i + 1] * a; b += d[i + 2] * a; n += a;
                    }
                    resolve(n > 1 ? [r / n, g / n, b / n] : null);
                } catch (e) { resolve(null); }
            };
            img.onerror = () => resolve(null);
        });
        this._imgCache.set(url, p);
        p.then(c => { this._imgCache.set(url, c); if (c) this.update(); });
        img.src = url;
        return null;
    }
};

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => SystemBar.init());
} else {
    SystemBar.init();
}
