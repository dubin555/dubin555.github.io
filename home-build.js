// 首页“关于我”搭建动画。自己实现，不依赖第三方代码。
// 效果：几个光标先绕圈，然后分头把页面一块块搭出来——
//   拖出标尺参考线；十字准星拉出方框（显示宽 × 高）；I 形光标逐字打字，大标题从小字号放大；
//   列表的后续项由“选中第一项 → 按住 ⌥ 拖出副本 → 重新打字”生成，并显示红色间距标注；
//   搭完后光标跟着鼠标飞一会儿再散去。
// 只在首页、桌面宽度下播放；同一标签页只播一次，地址加 ?play 强制重播；右下角可跳过。
// 是否播放由 index.md 里的内联脚本提前决定（给 <html> 加 hb-pending），避免内容先闪一下。
(() => {
	const root = document.documentElement;
	if (!root.classList.contains('hb-pending')) return;
	window.__hbStarted = true;
	const KEY = 'home-build-played';
	const main = document.querySelector('main');
	const content = main && main.querySelector('.sl-markdown-content');
	const reveal = () => root.classList.remove('hb-pending');
	if (!content) return reveal();

	// ---------- 样式 ----------
	const css = document.createElement('style');
	css.textContent = `
	.hb-hide{visibility:hidden}
	.hb-ch{opacity:0}
	.hb-ch.on{opacity:1}
	.hb-layer{position:absolute;left:0;top:0;width:0;height:0;z-index:1000;pointer-events:none}
	.hb-layer *{box-sizing:border-box}
	.hb-agent{position:absolute;left:0;top:0;will-change:transform;transition:opacity .4s}
	.hb-agent svg{display:block;overflow:visible;filter:drop-shadow(0 1px 1px rgb(0 0 0/.25))}
	.hb-alt{position:absolute;left:-14px;top:-12px;padding:0 4px;border-radius:4px;background:#e03131;color:#fff;
	  font:600 10px/14px system-ui,sans-serif;opacity:0;transition:opacity .15s}
	.hb-alt.on{opacity:1}
	.hb-box{position:absolute;border:1px dashed;background:color-mix(in srgb,var(--sl-color-gray-5) 55%,transparent);
	  border-radius:2px;transition:opacity .35s}
	.hb-badge{position:absolute;padding:1px 6px;border-radius:4px;color:#fff;font:500 10px/15px ui-monospace,monospace;
	  white-space:nowrap}
	.hb-sel{position:absolute;border:1.5px solid;border-radius:2px;transition:opacity .2s}
	.hb-sel i{position:absolute;width:6px;height:6px;background:#fff;border:1.5px solid;border-color:inherit}
	.hb-caret{position:absolute;width:2px;animation:hb-blink 1s steps(1) infinite}
	@keyframes hb-blink{50%{opacity:0}}
	.hb-ruler{position:absolute;width:14px;border-right:1px solid var(--sl-color-gray-5);
	  background:repeating-linear-gradient(to bottom,var(--sl-color-gray-4) 0 1px,transparent 1px 8px) right/5px 100% no-repeat,
	  var(--sl-color-gray-7,var(--sl-color-black));opacity:0;transition:opacity .4s}
	.hb-guide{position:absolute;width:1px;background:#e03131;opacity:.75;transition:opacity .4s,box-shadow .15s}
	.hb-guide.snap{box-shadow:0 0 0 2px rgb(224 49 49/.25)}
	.hb-measure{position:absolute;width:1px;background:#e03131}
	.hb-measure b{position:absolute;left:5px;top:50%;transform:translateY(-50%);padding:0 4px;border-radius:3px;
	  background:#e03131;color:#fff;font:600 10px/14px ui-monospace,monospace}
	.hb-skip{position:fixed;right:1.25rem;bottom:1.25rem;z-index:1001;padding:.35rem .9rem;border-radius:999px;
	  border:1px solid var(--sl-color-gray-4);background:var(--sl-color-black);color:var(--sl-color-white);
	  font-size:.8rem;cursor:pointer}
	.hb-skip:hover{border-color:var(--sl-color-accent)}`;
	document.head.appendChild(css);

	// ---------- 工具 ----------
	const ABORT = Symbol('abort');
	let aborted = false;
	let speed = 1;
	const T = (ms) => ms / speed;
	const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
	const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
	const tween = (ms, fn) =>
		new Promise((res, rej) => {
			const t0 = performance.now();
			const step = (now) => {
				if (aborted) return rej(ABORT);
				const k = ms <= 0 ? 1 : Math.min(1, (now - t0) / ms);
				fn && fn(k);
				k < 1 ? requestAnimationFrame(step) : res();
			};
			requestAnimationFrame(step);
		});
	const wait = (ms) => tween(ms);
	const rectOf = (el) => {
		const r = el.getBoundingClientRect();
		return { left: r.left + scrollX, top: r.top + scrollY, width: r.width, height: r.height,
			right: r.right + scrollX, bottom: r.bottom + scrollY };
	};
	const layer = document.createElement('div');
	layer.className = 'hb-layer';
	document.body.appendChild(layer);
	const mk = (cls, style = {}, parent = layer) => {
		const d = document.createElement('div');
		d.className = cls;
		Object.assign(d.style, style);
		parent.appendChild(d);
		return d;
	};
	const place = (el, x, y, w, h) => {
		el.style.left = x + 'px';
		el.style.top = y + 'px';
		if (w != null) el.style.width = Math.max(0, w) + 'px';
		if (h != null) el.style.height = Math.max(0, h) + 'px';
	};

	// ---------- 要搭的块 ----------
	// 标题 h1、正文段落、小标题、列表项；列表的第 2 项起是“副本”，等第 1 项搭完再复制
	const tasks = [];
	const h1 = main.querySelector('h1');
	if (h1) tasks.push({ el: h1, box: h1, heading: true });
	for (const child of content.children) {
		if (child.matches('.sl-heading-wrapper, h2, h3')) {
			const h = child.matches('h2, h3') ? child : child.querySelector('h2, h3');
			tasks.push({ el: h, box: child, heading: true });
		} else if (child.matches('ul, ol')) {
			let master = null;
			let prev = null;
			for (const li of child.children) {
				const t = { el: li, box: li, master, prev };
				tasks.push(t);
				master = master || t;
				prev = t;
			}
		} else {
			tasks.push({ el: child, box: child });
		}
	}
	for (const t of tasks) t.box.classList.add('hb-hide');
	reveal(); // 容器（ul 等）恢复可见，具体的块仍由 hb-hide 藏着

	// 拆字：文字节点拆成一个个 span，保留链接、加粗等结构；搭完后还原
	const split = (el) => {
		const orig = el.cloneNode(true);
		const nodes = [];
		const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
		while (w.nextNode()) nodes.push(w.currentNode);
		const spans = [];
		for (const n of nodes) {
			if (!n.data.trim()) continue;
			const f = document.createDocumentFragment();
			for (const ch of n.data) {
				const s = document.createElement('span');
				s.className = 'hb-ch';
				s.textContent = ch;
				f.appendChild(s);
				spans.push(s);
			}
			n.replaceWith(f);
		}
		return { orig, spans };
	};
	const restore = (t) => {
		if (t.split) t.el.replaceChildren(...Array.from(t.split.orig.childNodes));
		t.split = null;
		t.el.style.transform = '';
		t.el.style.transformOrigin = '';
		t.box.classList.remove('hb-hide');
		// 不留空的 class/style 属性，结束后 DOM 与原页面一致
		for (const el of [t.el, t.box]) {
			if (!el.getAttribute('class')) el.removeAttribute('class');
			if (!el.getAttribute('style')) el.removeAttribute('style');
		}
		t.done = true;
	};

	// ---------- 光标 ----------
	const ICONS = {
		arrow: (c) => `<svg width="16" height="22" viewBox="0 0 16 22"><path d="M1 1v17l4.6-4.3 3.1 7 2.8-1.2-3-6.8H15z" fill="${c}" stroke="#fff" stroke-width="1.4" stroke-linejoin="round"/></svg>`,
		cross: (c) => `<svg width="22" height="22" viewBox="-11 -11 22 22" style="margin:-11px 0 0 -11px"><path d="M0-10v7M0 3v7M-10 0h7M3 0h7" stroke="#fff" stroke-width="3.2"/><path d="M0-10v7M0 3v7M-10 0h7M3 0h7" stroke="${c}" stroke-width="1.4"/></svg>`,
		ibeam: (c) => `<svg width="10" height="20" viewBox="0 0 10 20" style="margin:-10px 0 0 -5px"><path d="M1 1.5c2 0 4 .5 4 2v13c0 1.5-2 2-4 2M9 1.5c-2 0-4 .5-4 2v13c0 1.5 2 2 4 2M3 10h4" fill="none" stroke="#fff" stroke-width="3"/><path d="M1 1.5c2 0 4 .5 4 2v13c0 1.5-2 2-4 2M9 1.5c-2 0-4 .5-4 2v13c0 1.5 2 2 4 2M3 10h4" fill="none" stroke="${c}" stroke-width="1.3"/></svg>`,
	};
	class Agent {
		constructor(color, x, y) {
			this.color = color;
			this.node = mk('hb-agent');
			this.node.style.opacity = '0';
			this.iconBox = mk('', {}, this.node);
			this.altTag = mk('hb-alt', {}, this.node);
			this.altTag.textContent = '⌥';
			this.vx = 0;
			this.vy = 0;
			this.icon('arrow');
			this.set(x, y);
		}
		icon(kind) {
			if (this.kind === kind) return;
			this.kind = kind;
			this.iconBox.innerHTML = ICONS[kind](this.color);
		}
		set(x, y) {
			this.x = x;
			this.y = y;
			this.node.style.transform = `translate(${x}px,${y}px)`;
		}
		async moveTo(x, y, min = 160, max = 720) {
			const sx = this.x, sy = this.y;
			const d = Math.hypot(x - sx, y - sy);
			if (d < 1) return;
			const nx = -(y - sy) / d, ny = (x - sx) / d;
			const bend = (Math.random() - 0.5) * Math.min(90, d * 0.3); // 走一点弧线，不走直线
			await tween(T(clamp(d * 0.9, min, max)), (k) => {
				const e = ease(k), b = Math.sin(Math.PI * e) * bend;
				this.set(sx + (x - sx) * e + nx * b, sy + (y - sy) * e + ny * b);
			});
		}
		async click() {
			this.iconBox.style.transform = 'scale(.85)';
			await wait(T(70));
			this.iconBox.style.transform = '';
		}
	}

	// ---------- 场景元素：标尺与参考线 ----------
	const cr = rectOf(content);
	const top = h1 ? rectOf(h1).top : cr.top;
	const rulerX = cr.left - 30;
	const ruler = mk('hb-ruler');
	place(ruler, rulerX, top - 8, null, cr.bottom - top + 16);
	const guide = mk('hb-guide');
	guide.style.opacity = '0';
	place(guide, rulerX + 14, top - 8, null, cr.bottom - top + 16);
	const snap = async (t) => {
		if (Math.abs(rectOf(t.box).left - cr.left) > 2) return;
		guide.classList.add('snap');
		await wait(T(140)).catch(() => {});
		guide.classList.remove('snap');
	};

	// ---------- 搭建动作 ----------
	const inView = (t) => rectOf(t.box).top < scrollY + innerHeight + 120;

	async function drawBox(a, t, from) {
		const r = rectOf(t.box);
		const box = mk('hb-box', { borderColor: a.color });
		const badge = mk('hb-badge', { background: a.color });
		if (from) {
			// 副本：从拖过来的位置把框调整到目标大小
			place(box, r.left, r.top, from.width, from.height);
			badge.remove();
			await tween(T(220), (k) => place(box, r.left, r.top, from.width + (r.width - from.width) * ease(k),
				from.height + (r.height - from.height) * ease(k)));
			return box;
		}
		await a.moveTo(r.left, r.top);
		a.icon('cross');
		await a.click();
		await tween(T(clamp(220 + r.width * 0.5, 260, 620)), (k) => {
			const e = ease(k), w = r.width * e, h = r.height * e;
			place(box, r.left, r.top, w, h);
			a.set(r.left + w, r.top + h);
			place(badge, r.left + w + 8, r.top + h + 6);
			badge.textContent = `${Math.round(w)} × ${Math.round(h)}`;
		});
		badge.remove();
		snap(t);
		return box;
	}

	async function typeInto(a, t, box) {
		t.split = split(t.el);
		const spans = t.split.spans;
		if (t.heading) {
			t.el.style.transformOrigin = 'left center';
			t.el.style.transform = 'scale(.6)';
		}
		t.box.classList.remove('hb-hide');
		box.style.opacity = '0';
		setTimeout(() => box.remove(), 400);
		a.icon('ibeam');
		const caret = mk('hb-caret', { background: a.color });
		const per = spans.length > 140 ? 4 : spans.length > 60 ? 2 : 1; // 长段落一次多出几个字
		const at = (s) => {
			const r = s.getBoundingClientRect();
			return { x: r.right + scrollX, y: r.top + scrollY, h: r.height };
		};
		if (spans.length) {
			const p = at(spans[0]);
			await a.moveTo(p.x - 4, p.y + p.h / 2, 120, 400);
		}
		for (let i = 0; i < spans.length; i += per) {
			for (let j = i; j < Math.min(spans.length, i + per); j++) spans[j].classList.add('on');
			const p = at(spans[Math.min(spans.length, i + per) - 1]);
			place(caret, p.x + 1, p.y, null, p.h);
			a.set(p.x + 3, p.y + p.h / 2);
			await wait(T(spans[i].textContent === ' ' ? 20 : 34));
		}
		caret.remove();
		if (t.heading) {
			// 大标题：先小字号打完，再一级级放大到正常大小
			for (const s of [0.72, 0.86, 1]) {
				await wait(T(90));
				t.el.style.transform = `scale(${s})`;
			}
		}
		a.icon('arrow');
		restore(t);
	}

	async function duplicate(a, t) {
		const m = rectOf(t.master.box);
		const r = rectOf(t.box);
		await a.moveTo(m.left + 24, m.top + m.height / 2);
		const sel = mk('hb-sel', { borderColor: a.color });
		place(sel, m.left - 3, m.top - 3, m.width + 6, m.height + 6);
		for (const [x, y] of [[-4, -4], [m.width + 2, -4], [-4, m.height + 2], [m.width + 2, m.height + 2]]) {
			const h = document.createElement('i');
			place(h, x, y);
			sel.appendChild(h);
		}
		await a.click();
		a.altTag.classList.add('on');
		const ghost = mk('hb-box', { borderColor: a.color });
		const measure = mk('hb-measure');
		const label = document.createElement('b');
		measure.appendChild(label);
		const prev = rectOf(t.prev.box);
		const dy = r.top - m.top;
		await tween(T(clamp(260 + dy * 0.6, 300, 700)), (k) => {
			const y = m.top + dy * ease(k);
			place(ghost, r.left, y, m.width, m.height);
			a.set(r.left + 24, y + m.height / 2);
			const gap = Math.max(0, y - prev.bottom);
			place(measure, r.left + 40, prev.bottom, null, gap);
			measure.style.opacity = gap > 2 ? '1' : '0';
			label.textContent = Math.round(gap);
		});
		a.altTag.classList.remove('on');
		measure.remove();
		sel.style.opacity = '0';
		setTimeout(() => sel.remove(), 250);
		const box = await drawBox(a, t, m);
		ghost.remove();
		await typeInto(a, t, box);
	}

	async function build(a, t) {
		if (t.master) return duplicate(a, t);
		const box = await drawBox(a, t);
		await typeInto(a, t, box);
	}

	// ---------- 调度 ----------
	const ready = (t) => !t.taken && (!t.master || t.prev.done) && inView(t);
	const next = () => tasks.find(ready);
	async function run(a) {
		while (!aborted) {
			if (tasks.every((t) => t.taken)) return;
			const t = next();
			if (!t) {
				// 没活可干（等上一项，或者要等用户往下滚）：原地晃一下
				await a.moveTo(a.x + (Math.random() - 0.5) * 40, a.y + (Math.random() - 0.5) * 30, 300, 500);
				continue;
			}
			t.taken = true;
			// 可做的块积压越多，越快
			speed = 1 + Math.min(1.5, tasks.filter((x) => !x.taken && inView(x)).length / 6);
			await build(a, t);
		}
	}

	// ---------- 开场与收尾 ----------
	const COLORS = ['#1971c2', '#2f9e44', '#e8590c', '#9c36b5'];
	const cx = cr.left + cr.width * 0.45;
	const cy = Math.max(top + 40, scrollY + innerHeight * 0.3);
	const agents = COLORS.map((c) => new Agent(c, cx, cy));
	let mouse = null;
	const onMove = (e) => (mouse = { x: e.pageX, y: e.pageY });
	addEventListener('mousemove', onMove, { passive: true });

	async function intro() {
		agents.forEach((a) => (a.node.style.opacity = '1'));
		ruler.style.opacity = '1';
		await tween(1300, (k) => {
			agents.forEach((a, i) => {
				const ang = (i / agents.length) * Math.PI * 2 + k * Math.PI * 2.2;
				const rad = 20 + 50 * ease(Math.min(1, k * 2));
				a.set(cx + Math.cos(ang) * rad, cy + Math.sin(ang) * rad * 0.7);
			});
		});
	}

	async function dragGuide(a) {
		await a.moveTo(rulerX + 7, cy);
		await a.click();
		guide.style.opacity = '.75';
		await tween(T(380), (k) => {
			const x = rulerX + 14 + (cr.left - rulerX - 14) * ease(k);
			guide.style.left = x + 'px';
			a.set(x, cy);
		});
	}

	async function finale() {
		ruler.style.opacity = '0';
		guide.style.opacity = '0';
		// 群飞：跟着鼠标，彼此保持距离
		await tween(2200, () => {
			const tx = mouse ? mouse.x : cx, ty = mouse ? mouse.y : cy;
			agents.forEach((a, i) => {
				const ang = (i / agents.length) * Math.PI * 2 + performance.now() / 900;
				let ax = (tx + Math.cos(ang) * 46 - a.x) * 0.012, ay = (ty + Math.sin(ang) * 34 - a.y) * 0.012;
				for (const b of agents) {
					if (b === a) continue;
					const dx = a.x - b.x, dy = a.y - b.y, d2 = dx * dx + dy * dy + 1;
					if (d2 < 900) { ax += (dx / d2) * 8; ay += (dy / d2) * 8; }
				}
				a.vx = (a.vx + ax) * 0.88;
				a.vy = (a.vy + ay) * 0.88;
				a.set(a.x + a.vx, a.y + a.vy);
			});
		});
		agents.forEach((a) => (a.node.style.opacity = '0'));
		await wait(400);
	}

	const skip = document.createElement('button');
	skip.type = 'button';
	skip.className = 'hb-skip';
	skip.textContent = root.lang.startsWith('en') ? 'Skip animation' : '跳过动画';
	document.body.appendChild(skip);

	let finished = false;
	const finish = () => {
		if (finished) return;
		finished = true;
		aborted = true;
		tasks.forEach(restore);
		layer.remove();
		skip.remove();
		removeEventListener('mousemove', onMove);
		removeEventListener('resize', finish);
		try { sessionStorage.setItem(KEY, '1'); } catch {}
	};
	skip.addEventListener('click', finish);
	addEventListener('resize', finish);

	(async () => {
		try {
			await intro();
			await Promise.all(agents.map((a, i) => (i === 0 ? dragGuide(a).then(() => run(a)) : wait(i * 120).then(() => run(a)))));
			while (!tasks.every((t) => t.done)) await wait(100);
			await finale();
		} catch (e) {
			if (e !== ABORT) console.error(e);
		}
		finish();
	})();
})();
