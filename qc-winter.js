/**
 * QC WINTER — святкова панорама на стартовій сторінці блокнота.
 *
 * Вечірнє небо, ялинки й цех у шапці меню та на екрані входу за PIN; падає сніг,
 * на логотип, плашку «Контролер» і вікно входу поступово намітає снігові шапки.
 *
 * Підключається одним рядком в index.html після qc-core.js. Прибрати оформлення
 * зовсім — видалити цей рядок. Поза сезоном (SEASON) файл не робить нічого.
 *
 * Правила:
 *   — qc-core.js і журнали не чіпаємо: модуль лише домальовує шар поверх розмітки;
 *   — нічого не перехоплює дотики (pointer-events: none), картки й ярлики
 *     «чек-лист не здано» снігом не закриваються;
 *   — будь-яка помилка тут прибирає оформлення, а меню працює далі;
 *   — до 30 кадрів/с; коли шапку прогорнули або вкладка у фоні — нічого не малюється;
 *   — якщо в системі вимкнено анімацію, сніг лежить, але не падає.
 */
(function () {
    'use strict';

    // Сезон за годинником пристрою, щороку: перший і останній день, [місяць, число]
    const SEASON = { from: [12, 1], to: [1, 14] };
    const GROW_SECONDS = 45;      // за скільки намітає повні шапки
    const DENSITY = .75;          // сила снігопаду: 0 — немає, 1 — густий
    const GROUND = '#f8fafc';     // тло сторінки: нижній пагорб переходить просто в нього

    const CSS = `
.qcw { pointer-events: none; }
.qcw-on body { position: relative; }
.qcw-on .container { position: relative; z-index: 1; }
.qcw-on header { margin-bottom: 4.5rem; padding-bottom: 3.5rem; }
.qcw-on header h1 { color: #fff; }
.qcw-on header p, .qcw-on #current-date { color: #d5ece6; }
.qcw-on #qcLogin { background: #052f30 !important; backdrop-filter: none !important; }
.qcw-rel { position: relative; z-index: 1; }
.qcw-sky { position: absolute; left: 0; top: 0; width: 100%; z-index: 0; overflow: hidden; background: #052f30; }
#qcLogin .qcw-sky { height: 100%; }
.qcw-sky svg, .qcw-sky canvas { position: absolute; left: 0; top: 0; max-width: none; display: block; }
.qcw-cap { position: absolute; z-index: 3; max-width: none; }
.qcw-crumbs { position: fixed; left: 0; top: 0; z-index: 5000; max-width: none; }`;

    const root = document.documentElement;
    const calm = matchMedia('(prefers-reduced-motion: reduce)');
    const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
    const rng = s => () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;   // той самий краєвид щоразу
    const skies = [];             // меню і, коли показано, екран входу
    let on = false, failed = false, styleEl = null, watcher = null, sizes = null, layoutTimer = 0;
    let level = .25, raf = 0, last = 0, clock = 0, crumbs = [], crumbCanvas = null;

    function inSeason(d) {
        const n = (d.getMonth() + 1) * 100 + d.getDate();
        const a = SEASON.from[0] * 100 + SEASON.from[1], b = SEASON.to[0] * 100 + SEASON.to[1];
        return a <= b ? n >= a && n <= b : n >= a || n <= b;
    }
    function make(tag, cls) {
        const e = document.createElement(tag);
        e.className = 'qcw ' + cls; e.setAttribute('aria-hidden', 'true');
        return e;
    }
    function fit(c, w, h) {
        const k = Math.min(window.devicePixelRatio || 1, 2);
        c.width = Math.round(w * k); c.height = Math.round(h * k);
        c.style.width = w + 'px'; c.style.height = h + 'px';
        const x = c.getContext('2d'); x.setTransform(k, 0, 0, k, 0, 0);
        return x;
    }

    /* ---------------------------------------------------------------
       СНІГОВА ШАПКА на логотипі, плашці «Контролер» і вікні входу
       --------------------------------------------------------------- */
    class Cap {
        constructor(el, seed, big) {
            const r = this.r = rng(4201 + seed * 7919);
            this.el = el; this.big = big; this.k = 1; this.key = '';
            this.bumps = Array.from({ length: 4 }, (_, i) => ({ c: (i + .15 + r() * .7) / 4, w: (.26 + r() * .3) / 4, h: .2 + r() * .8 }));
            this.wob = [r() * 6, r() * 6];
            this.inside = el.tagName !== 'IMG';
            if (this.inside) el.classList.add('qcw-rel');
            this.c = make('canvas', 'qcw-cap');
        }
        layout() {   // дешево, якщо нічого не змінилося
            const e = this.el, w = e.offsetWidth, h = e.offsetHeight;
            // батько для зсувів може змінитися, коли Tailwind застосує класи шапки
            const host = this.inside ? e : e.offsetParent || e.parentElement;
            if (this.c.parentElement !== host) host.appendChild(this.c);
            const at = this.inside ? [-e.clientLeft, -e.clientTop] : [e.offsetLeft, e.offsetTop];
            const key = [w, h > 30, at].join();
            if (key === this.key) return;
            this.key = key; this.w = h > 30 ? w : 0;   // логотип ще не завантажився — шапки немає
            this.c.style.display = this.w ? '' : 'none';
            if (!this.w) return;
            this.W = w + 12;
            this.H = this.big ? clamp(w * .17, 40, 62) : clamp(w * .085, 11, Math.min(31, h * .29));
            this.drop = clamp(this.H / 26, .45, 1.15);
            this.x = fit(this.c, this.W, this.H + 16);
            this.c.style.left = at[0] - 6 + 'px'; this.c.style.top = at[1] - this.H + 'px';
            this.dots = new Float32Array(Math.round(this.W * this.H * .6) * 3).map(() => this.r());
            this.drawn = -1;
        }
        end(x) {   // округлі краї
            const d = clamp(Math.min(x, this.W - x) / Math.min(this.H * .85, 24), 0, 1);
            return Math.sqrt(1 - (1 - d) ** 2);
        }
        base(g) { return this.H - 5 * this.drop * Math.min(1, g * 1.7); }
        top(x, g) {
            let p = .4;
            for (const b of this.bumps) p += b.h * .52 * Math.exp(-(((x / this.W - b.c) / b.w) ** 2));
            const y = this.base(g);
            return y - (this.H * Math.min(p, .5 + p * .42, 1) * g - (this.H - y)) * this.end(x);
        }
        bottom(x, g) {
            const m = this.drop * Math.min(1, g * 1.7);
            return this.base(g) + (10 + 2.2 * Math.sin(x / 26 + this.wob[0]) + 1.4 * Math.sin(x / 11 + this.wob[1])) * m * this.end(x);
        }
        draw() {
            const now = level * this.k;
            if (!this.w || now === this.drawn || Math.abs(now - this.drawn) < .012 && now < 1) return;
            this.drawn = now;
            const c = this.x, W = this.W, H = this.H, g = now ** .75;
            const shape = dy => {
                c.beginPath(); c.moveTo(0, this.top(0, g) + dy);
                for (let x = 0; x <= W; x += x < 8 || x > W - 9 ? .5 : 2) c.lineTo(x, this.top(x, g) + dy);
                for (let x = W; x >= 0; x -= x <= 8 || x > W - 8 ? .5 : 2) c.lineTo(x, this.bottom(x, g) + dy);
                c.closePath();
            };
            c.clearRect(0, 0, W, H + 16);
            for (const [dy, a] of [[6, .05], [4, .08], [2, .16]]) { shape(dy); c.fillStyle = 'rgba(10,60,56,' + a + ')'; c.fill(); }
            c.save(); shape(0);
            const fill = c.createLinearGradient(0, H * (1 - g), 0, H + 8);
            fill.addColorStop(0, '#fff'); fill.addColorStop(.45, '#fff'); fill.addColorStop(1, '#d8ebe7');
            c.fillStyle = fill; c.fill(); c.clip();
            // зернисті тіні, як крейдою: густіші внизу й на схилах праворуч
            c.fillStyle = '#9fc6bf'; c.beginPath();
            const d = this.dots, n = d.length * Math.min(1, g + .15);
            for (let i = 0; i + 2 < n; i += 3) {
                const x = d[i] * W, t = this.top(x, g), slope = this.top(x + 5, g) - this.top(x - 5, g);
                if (d[i + 2] < clamp(d[i + 1] * .62 - .16 + slope * .085, 0, .8)) c.rect(x, t + d[i + 1] * (this.bottom(x, g) - t), 1, 1);
            }
            c.fill(); c.restore();
        }
        shed() {   // від дотику сніг осипається і намітає знову
            if (!this.w || level * this.k < .15) return;
            const b = this.c.getBoundingClientRect(), g = (level * this.k) ** .75;
            for (let i = 0; i < 46; i++) {
                const x = this.r() * this.W, t = this.top(x, g);
                crumbs.push({ x: b.left + x, y: b.top + t + this.r() * (this.H - t), r: 1.5 + this.r() ** 2 * 7, vx: (this.r() - .5) * 60, vy: -20 - this.r() * 60, a: 1 });
            }
            this.k = .1;
        }
        remove() { this.c.remove(); if (this.inside) this.el.classList.remove('qcw-rel'); }
    }

    function drawCrumbs(dt) {
        if (!crumbs.length) { if (crumbCanvas) { crumbCanvas.remove(); crumbCanvas = null; } return; }
        if (!crumbCanvas) {
            crumbCanvas = make('canvas', 'qcw-crumbs'); document.body.appendChild(crumbCanvas);
            crumbCanvas.x = fit(crumbCanvas, innerWidth, innerHeight);
        }
        const c = crumbCanvas.x; c.clearRect(0, 0, innerWidth, innerHeight);
        for (const p of crumbs) {
            p.vy += 620 * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.a -= dt * .9;
            c.globalAlpha = clamp(p.a * 1.6, 0, 1); c.fillStyle = p.r > 4 ? '#d8ebe7' : '#fff';
            c.beginPath(); c.arc(p.x, p.y, p.r, 0, 7); c.fill();
        }
        crumbs = crumbs.filter(p => p.a > 0 && p.y < innerHeight + 20);
    }

    /* ---------------------------------------------------------------
       КРАЄВИД. SVG малюється один раз на розмір; усе рухоме (сніг, зорі,
       дим) — на одному полотні поверх, щоб планшет не перемальовував SVG.
       --------------------------------------------------------------- */
    function tree(x, y, h, far) {
        const [a, b, s] = far ? ['#3f8f80', '#357f72', '#cfe8e2'] : ['#0f5a45', '#0a4535', '#ffffff'];
        let o = `<rect x="${x - h * .03}" y="${y - h * .1}" width="${h * .06}" height="${h * .13}" fill="#3d2b1f"/>`;
        for (let i = 3; i >= 0; i--) {
            const w = h * (.11 + .068 * i), t = y - h + i * h * .19, d = h * .37, B = t + d;
            o += `<path d="M${x} ${t}Q${x + w * .3} ${t + d * .62} ${x + w} ${B}Q${x} ${B + h * .06} ${x - w} ${B}Q${x - w * .3} ${t + d * .62} ${x} ${t}Z" fill="${a}"/>`
              + `<path d="M${x} ${t}Q${x + w * .3} ${t + d * .62} ${x + w} ${B}Q${x + w * .5} ${B + h * .03} ${x + w * .12} ${B + h * .03}Z" fill="${b}"/>`
              + `<path d="M${x} ${t}Q${x + w * .22} ${t + d * .5} ${x + w * .62} ${t + d * .78}Q${x + w * .3} ${t + d * .66} ${x + w * .12} ${t + d * .84}Q${x - w * .12} ${t + d * .62} ${x - w * .34} ${t + d * .86}Q${x - w * .5} ${t + d * .68} ${x - w * .74} ${t + d * .86}Q${x - w * .24} ${t + d * .52} ${x} ${t}Z" fill="${s}"/>`;
        }
        return o;
    }
    function scene(W, H, id) {
        const r = rng(31), small = W < 700, k = small ? .62 : 1;
        const hill = (base, amp, wave, ph, color) => {
            const y = x => H - base - amp * Math.abs(2 * x / W - 1) ** 1.7 - wave * Math.sin(x / (small ? 60 : 120) + ph) - wave * .5 * Math.sin(x / 47 + ph * 2);
            let d = `M0 ${H}`;
            for (let x = 0; x <= W; x += 6) d += `L${x} ${y(x).toFixed(1)}`;
            y.svg = `<path d="${d}L${W} ${y(W)}L${W} ${H}Z" fill="${color}"/>`;
            return y;
        };
        const h1 = hill(74 * k, 78 * k, 9, 1.2, '#4f9f8f'), h2 = hill(46 * k, 58 * k, 7, 3.1, '#a7d3c8');
        const h3 = hill(20 * k, 34 * k, 4, 5.2, '#e6f3f0'), h4 = hill(5, 8 * k, 2.5, .4, GROUND);
        const mx = W * .86, my = H * .2;
        const stars = Array.from({ length: small ? 22 : 54 }, () => ({ x: r() * W, y: r() * H * .52, r: .7 + r() * 1.1, p: r() * 6 }))
            .filter(s => s.y < h1(s.x) - 6 && Math.hypot(s.x - mx, s.y - my) > 34 * k);
        const far = [.03, .075, .12, .17, .225, .285, .74, .79, .835, .88, .93, .975]
            .map((u, i) => tree(u * W, h2(u * W) + 5, (34 + i * 7 % 18) * k, true)).join('');
        const near = (small ? [.05, .17, .3, .9] : [.025, .07, .118, .165, .222, .275, .905, .955, .99])
            .map((u, i) => tree(u * W, h3(u * W) + 7, [104, 74, 118, 66, 86, 52, 72, 108, 84][i] * k, false)).join('');
        // виробництво: цех із пилчастим дахом, труба, силоси
        const px = W * (small ? .7 : .8), py = h3(px) + 6;
        const plant = `<g transform="translate(${px} ${py}) scale(${k})">
            <rect x="-13" y="-92" width="11" height="60" fill="#c8583a"/><rect x="-13" y="-92" width="11" height="7" fill="#fff"/><rect x="-6" y="-85" width="4" height="50" fill="#a94529"/>
            <path d="M-68 0V-38L-46 -52V-38L-24 -52V-38L-2 -52V-38L20 -52V0Z" fill="#f4e9da"/><path d="M4 0V-44L20 -52V0Z" fill="#dcccb6"/>
            <path d="M-71 -37L-46 -55V-46L-68 -31ZM-49 -37L-24 -55V-46L-46 -31ZM-27 -37L-2 -55V-46L-24 -31ZM-5 -37L23 -56V-46L-2 -31Z" fill="#fff"/>
            ${[-60, -44, -28, -12].map(x => `<rect x="${x}" y="-25" width="9" height="11" rx="1" fill="#ffd884"/>`).join('')}<rect x="5" y="-19" width="11" height="19" rx="1" fill="#0f5a45"/>
            <rect x="27" y="-50" width="17" height="52" rx="3" fill="#dfe8ea"/><rect x="37" y="-48" width="7" height="50" rx="2" fill="#b9c9cc"/><path d="M25 -47Q26 -60 35.5 -60Q45 -60 46 -47Q41 -50 35 -46Q30 -50 25 -47Z" fill="#fff"/>
            <rect x="48" y="-40" width="17" height="42" rx="3" fill="#dfe8ea"/><rect x="58" y="-38" width="7" height="40" rx="2" fill="#b9c9cc"/><path d="M46 -37Q47 -50 56.5 -50Q66 -50 67 -37Q62 -40 56 -36Q51 -40 46 -37Z" fill="#fff"/></g>`;
        const svg = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
            <defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#052f30"/><stop offset=".55" stop-color="#0d5a52"/><stop offset="1" stop-color="#5db09c"/></linearGradient></defs>
            <rect width="${W}" height="${H}" fill="url(#${id})"/>
            <circle cx="${mx}" cy="${my}" r="${46 * k}" fill="#fff" opacity=".07"/><circle cx="${mx}" cy="${my}" r="${26 * k}" fill="#fdf6df"/><circle cx="${mx + 8 * k}" cy="${my - 5 * k}" r="${5 * k}" fill="#efe3bf"/><circle cx="${mx - 9 * k}" cy="${my + 8 * k}" r="${3.5 * k}" fill="#efe3bf"/>
            ${h1.svg}${h2.svg}${far}${h3.svg}${plant}${near}${h4.svg}</svg>`;
        return { svg, stars, smoke: { x: px - 7 * k, y: py - 98 * k, k } };
    }

    class Sky {
        constructor(host, caps, quiet, height) {
            this.host = host; this.quietEls = quiet; this.height = height; this.f = []; this.key = '';
            this.id = 'qcwSky' + skies.length;
            this.el = make('div', 'qcw-sky'); this.c = document.createElement('canvas');
            host.prepend(this.el);
            this.caps = caps.filter(c => c[0]).map((c, i) => new Cap(c[0], i + (c[1] ? 4 : 0), c[1]));
        }
        layout() {
            if (this.height) this.el.style.height = this.height() + 'px';
            const W = this.el.clientWidth, H = this.el.clientHeight, key = W + 'x' + H;
            if (W && H > 60 && key !== this.key) {
                this.key = key; this.W = W; this.H = H;
                Object.assign(this, scene(W, H, this.id));
                this.el.innerHTML = this.svg; this.svg = ''; this.el.appendChild(this.c);
                this.x = fit(this.c, W, H);
                this.f = Array.from({ length: Math.round(clamp(W * H / 7200, 24, 170) * DENSITY) }, () =>
                    ({ x: Math.random() * W, y: Math.random() * H, z: Math.random(), p: Math.random() * 7, q: .7 + Math.random() * .6, k: 1 }));
                this.still = false;
            }
            const o = this.el.getBoundingClientRect();
            // за заголовком сніжинки майже прозорі — текст читається
            this.quiet = this.quietEls.map(e => { const b = e.getBoundingClientRect(); return [b.left - o.left - 8, b.right - o.left + 8, b.top - o.top - 4, b.bottom - o.top + 4]; });
            this.caps.forEach(c => c.layout());
        }
        draw(dt) {
            this.caps.forEach(c => { if (c.k < 1) c.k = Math.min(1, c.k + dt / (GROW_SECONDS * .5)); c.draw(); });
            if (!this.x || calm.matches && this.still) return;
            const c = this.x, W = this.W, H = this.H, t = clock;
            c.clearRect(0, 0, W, H); c.fillStyle = '#fff';
            for (const s of this.stars) { c.globalAlpha = .6 - .35 * Math.cos(t * 1.25 + s.p); c.beginPath(); c.arc(s.x, s.y, s.r, 0, 7); c.fill(); }
            for (let i = 0; i < 3; i++) {
                const u = (t / 6 + i / 3) % 1, m = this.smoke;
                c.globalAlpha = .75 * Math.min(1, u / .18) * (1 - u); c.beginPath();
                c.arc(m.x + 26 * u * m.k, m.y - 52 * u * m.k, 6 * m.k * (.5 + 1.8 * u), 0, 7); c.fill();
            }
            const wind = 10 * Math.sin(t / 5) + 5 * Math.sin(t / 1.9);
            for (const f of this.f) {
                f.y += (16 + 44 * f.z) * dt; f.x += (wind * (.4 + f.z) + 9 * Math.sin(t * 1.1 + f.p)) * dt;
                if (f.y > H + 6) { f.y = -6; f.x = Math.random() * W; }
                if (f.x < -6) f.x = W + 5; else if (f.x > W + 6) f.x = -5;
                const q = this.quiet.some(b => f.x > b[0] && f.x < b[1] && f.y > b[2] && f.y < b[3]) ? .22 : 1;
                f.k = this.still ? f.k + (q - f.k) * Math.min(1, dt * 5) : q;
                const r = 1.5 + 2.3 * f.z * f.z;
                c.globalAlpha = (.45 + .55 * f.z) * f.k; c.beginPath(); c.ellipse(f.x, f.y, r, r * f.q, f.p, 0, 7); c.fill();
            }
            this.still = true;
        }
        remove() { this.caps.forEach(c => c.remove()); this.el.remove(); }
    }

    /* ---------------------------------------------------------------
       ПОКАЗ: меню завжди, екран входу — поки він відкритий
       --------------------------------------------------------------- */
    let menuSky = null, loginSky = null;

    function safe(fn) {   // оформлення не має права зламати меню
        return function () {
            if (!on) return;
            try { return fn.apply(null, arguments); }
            catch (e) { failed = true; console.warn('QC WINTER вимкнено:', e); try { stop(); } catch (_) { /* уже прибрано */ } }
        };
    }
    const layout = safe(() => skies.forEach(s => s.layout()));
    // Tailwind, логотип, імʼя контролера і ярлики зʼявляються не одразу — підлаштовуємося
    const layoutSoon = () => { clearTimeout(layoutTimer); layoutTimer = setTimeout(layout, 60); };

    const checkLogin = safe(() => {
        const box = document.getElementById('qcLogin'), open = !!box && box.style.display !== 'none';
        if (box && !box.qcwSeen) { box.qcwSeen = true; watcher.observe(box, { attributes: true, attributeFilter: ['style'] }); }
        if (open && !loginSky) {
            const pin = document.getElementById('qcLoginPin'), card = pin && pin.parentElement;
            loginSky = new Sky(box, [[card, true]], [], null);
            skies.push(loginSky); sizes.observe(box); if (card) sizes.observe(card);
            loginSky.layout();
        } else if (!open && loginSky) {
            skies.splice(skies.indexOf(loginSky), 1); loginSky.remove(); loginSky = null;
            sizes.unobserve(box);
        }
    });

    const frame = safe(now => {
        raf = requestAnimationFrame(frame);
        if (now - last < 32) return;
        const dt = Math.min((now - last) / 1000, .1); last = now; clock += dt;
        level = calm.matches ? 1 : Math.min(1, level + dt / GROW_SECONDS);
        // екран входу закриває меню повністю; прогорнуту шапку теж не видно
        const s = loginSky || (scrollY < menuSky.H ? menuSky : null);
        if (s) s.draw(dt);
        drawCrumbs(dt);
    });

    const touch = safe(e => {
        if (calm.matches) return;
        skies.forEach(s => s.caps.forEach(c => { if (c.el.contains(e.target)) c.shed(); }));
    });

    function start() {
        const header = document.querySelector('header'), page = document.querySelector('.container');
        if (on || !header || !page) return;
        on = true;
        safe(() => {
            styleEl = document.createElement('style'); styleEl.textContent = CSS; document.head.appendChild(styleEl);
            root.classList.add('qcw-on');
            const logo = header.querySelector('img'), name = document.getElementById('sessionName'), date = document.getElementById('current-date');
            const quiet = [...header.querySelectorAll('h1, p')]; if (date) quiet.push(date);
            menuSky = new Sky(document.body, [[logo, false], [name && name.parentElement, false]], quiet,
                () => Math.round(header.getBoundingClientRect().bottom + scrollY + 26));
            skies.push(menuSky);
            sizes = new ResizeObserver(layoutSoon);
            [document.body, header, logo, name && name.parentElement].forEach(e => e && sizes.observe(e));
            watcher = new MutationObserver(checkLogin);
            watcher.observe(document.body, { childList: true });
            document.addEventListener('pointerdown', touch, { passive: true });
            layout(); checkLogin();
            raf = requestAnimationFrame(frame);
        })();
    }
    function stop() {
        on = false; cancelAnimationFrame(raf); clearTimeout(layoutTimer);
        document.removeEventListener('pointerdown', touch);
        if (watcher) watcher.disconnect();
        if (sizes) sizes.disconnect();
        skies.splice(0).forEach(s => s.remove()); menuSky = loginSky = null;
        crumbs = []; if (crumbCanvas) { crumbCanvas.remove(); crumbCanvas = null; }
        const box = document.getElementById('qcLogin'); if (box) box.qcwSeen = false;
        if (styleEl) styleEl.remove();
        root.classList.remove('qcw-on');
    }

    // Меню на планшеті може бути відкрите кілька днів — межі сезону перевіряємо й на ходу
    function check() { const yes = inSeason(new Date()); if (yes && !on && !failed) start(); else if (!yes && on) stop(); }
    check();
    setInterval(check, 30 * 60 * 1000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
})();
