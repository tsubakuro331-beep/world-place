"use strict";
/* 世界の場所と建築様式ノート
   GitHub Pages でそのまま動く静的アプリ（ビルド不要・相対パスのみ） */
const PLACES = window.PLACES || [];
const byId = Object.fromEntries(PLACES.map(p => [p.id, p]));
const app = document.getElementById("app");

/* ---------- ユーザーデータ（localStorage） ---------- */
const LS_KEY = "world-places-study-user-v1";
const IMG_CACHE_KEY = "world-places-study-img-v1";
function loadUser() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) {
      const d = JSON.parse(raw);
      return {
        favorites: Array.isArray(d.favorites) ? d.favorites : [],
        learned: Array.isArray(d.learned) ? d.learned : [],
        memos: d.memos && typeof d.memos === "object" ? d.memos : {},
        quiz: d.quiz && typeof d.quiz === "object" ? d.quiz : { correct: 0, total: 0 }
      };
    }
  } catch (e) { /* 破損時は初期化 */ }
  return { favorites: [], learned: [], memos: {}, quiz: { correct: 0, total: 0 } };
}
let user = loadUser();
function saveUser() {
  try { localStorage.setItem(LS_KEY, JSON.stringify(user)); } catch (e) { /* 容量不足などは無視 */ }
}
const isFav = id => user.favorites.includes(id);
const isLearned = id => user.learned.includes(id);
function toggleIn(list, id) {
  const i = list.indexOf(id);
  if (i >= 0) list.splice(i, 1); else list.push(id);
}

/* ---------- 写真（Wikipedia APIで代表画像を取得） ---------- */
let imgCache = {};
try { imgCache = JSON.parse(localStorage.getItem(IMG_CACHE_KEY) || "{}"); } catch (e) { imgCache = {}; }
const imgPending = new Map();

function wikiPageUrl(place) {
  return "https://en.wikipedia.org/wiki/" + encodeURIComponent(place.wiki.replace(/ /g, "_"));
}
/* 写真取得は最大50件ずつまとめてWikipedia APIへ（300か所でもリクエスト数を抑える） */
const thumbQueue = new Map();
let thumbTimer = null;
function fetchThumb(place) {
  /* 代表写真URLはデータに事前解決済み（API取得が止まる環境でも表示できる） */
  if (place.img) return Promise.resolve(place.img);
  if (imgCache[place.id]) return Promise.resolve(imgCache[place.id]);
  if (imgPending.has(place.id)) return imgPending.get(place.id);
  const p = new Promise(resolve => {
    thumbQueue.set(place.id, { place, resolve });
    if (!thumbTimer) thumbTimer = setTimeout(flushThumbs, 60);
  });
  imgPending.set(place.id, p);
  return p;
}
function flushThumbs() {
  thumbTimer = null;
  const batch = [...thumbQueue.values()].slice(0, 50);
  batch.forEach(b => thumbQueue.delete(b.place.id));
  if (thumbQueue.size && !thumbTimer) thumbTimer = setTimeout(flushThumbs, 60);
  if (!batch.length) return;
  const titles = batch.map(b => b.place.wiki).join("|");
  const url = "https://en.wikipedia.org/w/api.php?action=query&format=json&origin=*&redirects=1"
    + "&prop=pageimages&piprop=thumbnail&pithumbsize=900&titles=" + encodeURIComponent(titles);
  const ctrl = ("AbortController" in window) ? new AbortController() : null;
  const abortTimer = ctrl ? setTimeout(() => ctrl.abort(), 8000) : null;
  fetch(url, ctrl ? { signal: ctrl.signal } : undefined)
    .then(r => { if (abortTimer) clearTimeout(abortTimer); if (!r.ok) throw new Error("http " + r.status); return r.json(); })
    .then(json => {
      const q = (json && json.query) || {};
      const alias = {};
      (q.normalized || []).forEach(n => { alias[n.from] = n.to; });
      (q.redirects || []).forEach(rd => { alias[rd.from] = rd.to; });
      const byTitle = {};
      Object.values(q.pages || {}).forEach(pg => {
        if (pg.thumbnail && pg.thumbnail.source) byTitle[pg.title] = pg.thumbnail.source;
      });
      const resolveTitle = t => {
        let cur = t, guard = 0;
        while (alias[cur] && guard++ < 10) cur = alias[cur];
        return cur;
      };
      let changed = false;
      batch.forEach(b => {
        const src = byTitle[resolveTitle(b.place.wiki)] || null;
        if (src) { imgCache[b.place.id] = src; changed = true; }
        imgPending.delete(b.place.id);
        b.resolve(src);
      });
      if (changed) {
        try { localStorage.setItem(IMG_CACHE_KEY, JSON.stringify(imgCache)); } catch (e) { /* 無視 */ }
      }
    })
    .catch(() => {
      if (abortTimer) clearTimeout(abortTimer);
      batch.forEach(b => { imgPending.delete(b.place.id); b.resolve(null); });
    });
}

const FALLBACK_SVG = '<svg viewBox="0 0 120 84" aria-hidden="true"><path d="M8 78 L34 34 L46 52 L62 22 L78 48 L90 34 L112 78 Z" fill="rgba(255,255,255,.85)"/><rect x="52" y="52" width="16" height="26" fill="rgba(31,58,77,.85)"/><path d="M48 52 L60 40 L72 52 Z" fill="rgba(31,58,77,.85)"/></svg>';

function photoHTML(place, cls) {
  const c1 = place.palette[0] || "#8a9a5b";
  const c2 = place.palette[2] || "#1f3a4d";
  return '<div class="photo ' + (cls || "") + '" data-photo="' + place.id + '" role="img" aria-label="' + esc(place.name) + 'の写真">'
    + '<div class="fallback" style="background:linear-gradient(150deg,' + c1 + ',' + c2 + ')">'
    + FALLBACK_SVG
    + '<span class="fb-name">' + esc(place.name) + '</span>'
    + '<span class="fb-style">' + esc(place.style) + '／写真を読み込み中…</span>'
    + '</div></div>';
}

/* 画面に入った写真だけ読み込む */
const photoObserver = ("IntersectionObserver" in window)
  ? new IntersectionObserver(entries => {
      entries.forEach(en => {
        if (en.isIntersecting) {
          loadPhoto(en.target);
          photoObserver.unobserve(en.target);
        }
      });
    }, { rootMargin: "200px" })
  : null;

function loadPhoto(el) {
  const place = byId[el.getAttribute("data-photo")];
  if (!place || el.dataset.loaded) return;
  el.dataset.loaded = "1";
  fetchThumb(place).then(src => {
    if (!src) {
      const st = el.querySelector(".fb-style");
      if (st) st.textContent = place.style + "（写真を取得できませんでした）";
      return;
    }
    const img = new Image();
    img.alt = place.name + "の写真（Wikipedia）";
    /* 注意: DOMに入れる前のImageにloading=lazyを付けると読み込みが始まらない */
    img.referrerPolicy = "no-referrer";
    let done = false;
    const fail = () => {
      if (done) return; done = true;
      const st = el.querySelector(".fb-style");
      if (st) st.textContent = place.style + "（写真を表示できませんでした）";
    };
    const timer = setTimeout(() => {
      if (!done && !img.complete) { img.src = src + (src.includes("?") ? "&" : "?") + "retry=1"; setTimeout(fail, 12000); }
    }, 12000);
    img.onload = () => { if (done) return; done = true; clearTimeout(timer); el.appendChild(img); };
    img.onerror = () => { clearTimeout(timer); fail(); };
    img.src = src;
  });
}
function observePhotos(root) {
  root.querySelectorAll("[data-photo]").forEach(el => {
    if (photoObserver) photoObserver.observe(el); else loadPhoto(el);
  });
}

/* ---------- 共通 ---------- */
function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, c =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function uniq(arr) { return [...new Set(arr)]; }
function todayPlace() {
  const now = new Date();
  const dayNumber = Math.floor(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86400000);
  return PLACES[((dayNumber % PLACES.length) + PLACES.length) % PLACES.length];
}
function toggleButtonsHTML(place, small) {
  const cls = "btn secondary toggle" + (small ? " small" : "");
  return '<button type="button" class="' + cls + '" data-toggle-fav="' + place.id + '" aria-pressed="' + isFav(place.id) + '">'
    + (isFav(place.id) ? "★ お気に入り済み" : "☆ お気に入り") + '</button>'
    + '<button type="button" class="' + cls + ' learned" data-toggle-learned="' + place.id + '" aria-pressed="' + isLearned(place.id) + '">'
    + (isLearned(place.id) ? "✓ 学習済み" : "学習済みにする") + '</button>';
}
function bindToggleButtons(root, rerender) {
  root.querySelectorAll("[data-toggle-fav]").forEach(btn => {
    if (btn.dataset.bound) return; btn.dataset.bound = "1";
    btn.addEventListener("click", () => {
      toggleIn(user.favorites, btn.getAttribute("data-toggle-fav"));
      saveUser(); rerender();
    });
  });
  root.querySelectorAll("[data-toggle-learned]").forEach(btn => {
    if (btn.dataset.bound) return; btn.dataset.bound = "1";
    btn.addEventListener("click", () => {
      toggleIn(user.learned, btn.getAttribute("data-toggle-learned"));
      saveUser(); rerender();
    });
  });
}
function setActiveNav(name) {
  document.querySelectorAll("[data-nav]").forEach(a =>
    a.classList.toggle("active", a.getAttribute("data-nav") === name));
}

/* ---------- 一覧 ---------- */
const filters = { q: "", region: "", era: "", style: "", material: "", favOnly: false, learned: "all" };
const PAGE_SIZE = 60;
let homeShown = PAGE_SIZE;
let homeList = [];

function filteredPlaces() {
  const q = filters.q.trim().toLowerCase();
  return PLACES.filter(p => {
    if (filters.region && p.region !== filters.region) return false;
    if (filters.era && p.eraGroup !== filters.era) return false;
    if (filters.style && p.style !== filters.style) return false;
    if (filters.material && !p.materials.some(m => m.includes(filters.material))) return false;
    if (filters.favOnly && !isFav(p.id)) return false;
    if (filters.learned === "learned" && !isLearned(p.id)) return false;
    if (filters.learned === "unlearned" && isLearned(p.id)) return false;
    if (q) {
      const hay = [p.name, p.country, p.city, p.region, p.era, p.style, p.climate, p.meaning || "", p.summary, p.why,
        p.materials.join(" "), p.tags.join(" "), p.drawing.join(" ")].join(" ").toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function optionsHTML(values, current, allLabel) {
  return '<option value="">' + esc(allLabel) + '</option>' + values.map(v =>
    '<option value="' + esc(v) + '"' + (v === current ? " selected" : "") + '>' + esc(v) + '</option>').join("");
}

function cardHTML(p) {
  return '<article class="card">'
    + photoHTML(p)
    + '<div class="card-body">'
    + '<h3><a href="#/place/' + p.id + '">' + esc(p.name) + '</a></h3>'
    + '<div class="meta">' + esc(p.country) + '・' + esc(p.city) + '／' + esc(p.era) + '</div>'
    + '<div class="badges"><span class="badge style">' + esc(p.style) + '</span>'
    + '<span class="badge">' + esc(p.region) + '</span>'
    + (isLearned(p.id) ? '<span class="badge">✓ 学習済み</span>' : "")
    + '</div>'
    + '<p class="summary">' + esc(p.summary) + '</p>'
    + '<div class="card-actions">' + toggleButtonsHTML(p, true)
    + '<a class="btn small" href="#/place/' + p.id + '">詳しく見る</a></div>'
    + '</div></article>';
}

function renderHome() {
  setActiveNav("home");
  const today = todayPlace();
  const regions = uniq(PLACES.map(p => p.region));
  const eras = ["古代", "中世", "近世", "近代・現代"].filter(e => PLACES.some(p => p.eraGroup === e));
  const styles = uniq(PLACES.map(p => p.style)).sort((a, b) => a.localeCompare(b, "ja"));
  const materials = uniq(PLACES.flatMap(p => p.materials.map(m => m.replace(/（.*?）/g, ""))))
    .sort((a, b) => a.localeCompare(b, "ja"));
  const list = filteredPlaces();
  homeList = list;
  const shown = list.slice(0, homeShown);
  const learnedCount = PLACES.filter(p => isLearned(p.id)).length;

  app.innerHTML =
    '<h1>世界の場所と建築様式を、絵のために学ぶ</h1>'
    + '<p class="lead">有名な観光地・世界遺産を' + PLACES.length + 'か所。様式の違いと「なぜこの形なのか」を、宗教・権力・気候・素材・構造から読み解きます。</p>'

    + '<section class="section-card today" aria-label="今日の1か所">'
    + photoHTML(today)
    + '<div class="today-body"><span class="today-label">今日の1か所</span>'
    + '<h2 style="border:none;padding:0;margin:.4em 0"><a href="#/place/' + today.id + '">' + esc(today.name) + '</a></h2>'
    + '<div class="meta">' + esc(today.country) + '・' + esc(today.city) + '／' + esc(today.era) + '／' + esc(today.style) + '</div>'
    + '<p>' + esc(today.summary) + '</p>'
    + '<p><strong>意味・役割：</strong> ' + esc(today.meaning || "") + '</p>'
    + '<p><strong>なぜこの形？</strong> ' + esc(today.why) + '</p>'
    + '<div class="action-row"><a class="btn" href="#/place/' + today.id + '">この場所を詳しく見る</a>'
    + toggleButtonsHTML(today) + '</div>'
    + '</div></section>'

    + '<section class="section-card" aria-label="学習の進み具合">'
    + '<strong>学習済み ' + learnedCount + ' / ' + PLACES.length + ' か所</strong>'
    + '（お気に入り ' + user.favorites.length + ' か所）'
    + '<div class="progress-wrap" style="margin-top:8px"><div class="progress-bar" style="width:'
    + Math.round(learnedCount / PLACES.length * 100) + '%"></div></div></section>'

    + '<section class="filters" aria-label="検索と絞り込み">'
    + '<div class="row">'
    + '<div><label for="f-q">キーワード検索</label><input type="search" id="f-q" placeholder="例：ゴシック、城、砂漠" value="' + esc(filters.q) + '"></div>'
    + '<div><label for="f-region">地域</label><select id="f-region">' + optionsHTML(regions, filters.region, "すべての地域") + '</select></div>'
    + '<div><label for="f-era">時代</label><select id="f-era">' + optionsHTML(eras, filters.era, "すべての時代") + '</select></div>'
    + '<div><label for="f-style">様式</label><select id="f-style">' + optionsHTML(styles, filters.style, "すべての様式") + '</select></div>'
    + '<div><label for="f-material">素材</label><select id="f-material">' + optionsHTML(materials, filters.material, "すべての素材") + '</select></div>'
    + '<div><label for="f-learned">学習状況</label><select id="f-learned">'
    + '<option value="all"' + (filters.learned === "all" ? " selected" : "") + '>すべて</option>'
    + '<option value="learned"' + (filters.learned === "learned" ? " selected" : "") + '>学習済みだけ</option>'
    + '<option value="unlearned"' + (filters.learned === "unlearned" ? " selected" : "") + '>未学習だけ</option>'
    + '</select></div>'
    + '</div>'
    + '<div class="check-row"><label><input type="checkbox" id="f-fav"' + (filters.favOnly ? " checked" : "") + '> お気に入りだけ表示</label>'
    + '<button type="button" class="btn secondary small" id="f-reset">絞り込みをリセット</button></div>'
    + '</section>'

    + '<p class="result-count" id="result-count">' + list.length + ' か所中 ' + shown.length + ' か所を表示中</p>'
    + (list.length
        ? '<div class="grid" id="place-grid">' + shown.map(cardHTML).join("") + '</div>'
          + '<div class="more-wrap" id="more-wrap">'
          + (shown.length < list.length
              ? '<button type="button" class="btn" id="more-btn">もっと見る（残り ' + (list.length - shown.length) + ' か所）</button>'
              : '')
          + '</div>'
        : '<div class="empty">条件に合う場所がありません。絞り込みをゆるめてみてください。</div>');

  const resetAndRender = () => { homeShown = PAGE_SIZE; renderHome(); };
  const rerenderKeepFocus = () => {
    homeShown = PAGE_SIZE;
    const activeId = document.activeElement && document.activeElement.id;
    const val = activeId === "f-q" ? document.getElementById("f-q").value : null;
    renderHome();
    if (activeId) {
      const el = document.getElementById(activeId);
      if (el) { el.focus(); if (val !== null && el.setSelectionRange) el.setSelectionRange(val.length, val.length); }
    }
  };
  document.getElementById("f-q").addEventListener("input", e => { filters.q = e.target.value; rerenderKeepFocus(); });
  document.getElementById("f-region").addEventListener("change", e => { filters.region = e.target.value; resetAndRender(); });
  document.getElementById("f-era").addEventListener("change", e => { filters.era = e.target.value; resetAndRender(); });
  document.getElementById("f-style").addEventListener("change", e => { filters.style = e.target.value; resetAndRender(); });
  document.getElementById("f-material").addEventListener("change", e => { filters.material = e.target.value; resetAndRender(); });
  document.getElementById("f-learned").addEventListener("change", e => { filters.learned = e.target.value; resetAndRender(); });
  document.getElementById("f-fav").addEventListener("change", e => { filters.favOnly = e.target.checked; resetAndRender(); });
  document.getElementById("f-reset").addEventListener("click", () => {
    Object.assign(filters, { q: "", region: "", era: "", style: "", material: "", favOnly: false, learned: "all" });
    resetAndRender();
  });
  const moreBtn = document.getElementById("more-btn");
  if (moreBtn) moreBtn.addEventListener("click", () => {
    const prev = homeShown;
    homeShown += PAGE_SIZE;
    const next = homeList.slice(prev, homeShown);
    const grid = document.getElementById("place-grid");
    if (grid && next.length) {
      grid.insertAdjacentHTML("beforeend", next.map(cardHTML).join(""));
      bindToggleButtons(grid, renderHome);
      observePhotos(grid);
    }
    const countEl = document.getElementById("result-count");
    if (countEl) countEl.textContent = homeList.length + " か所中 " + Math.min(homeShown, homeList.length) + " か所を表示中";
    const wrap = document.getElementById("more-wrap");
    if (wrap) {
      const remain = homeList.length - homeShown;
      wrap.innerHTML = remain > 0
        ? '<button type="button" class="btn" id="more-btn">もっと見る（残り ' + remain + ' か所）</button>'
        : '<p class="meta">すべて表示しました（' + homeList.length + ' か所）</p>';
      const nb = document.getElementById("more-btn");
      if (nb) nb.addEventListener("click", () => moreBtn.click());
    }
  });
  bindToggleButtons(app, renderHome);
  observePhotos(app);
}

/* ---------- 詳細 ---------- */
function renderDetail(id) {
  const p = byId[id];
  setActiveNav("home");
  if (!p) {
    app.innerHTML = '<div class="empty">その場所は見つかりませんでした。<br><a href="#/">場所一覧に戻る</a></div>';
    return;
  }
  const memo = user.memos[p.id] || "";
  app.innerHTML =
    '<p><a href="#/">← 場所一覧に戻る</a></p>'
    + '<div class="detail-head"><h1>' + esc(p.name) + '</h1>'
    + '<div class="badges"><span class="badge style">' + esc(p.style) + '</span>'
    + '<span class="badge">' + esc(p.region) + '</span><span class="badge">' + esc(p.eraGroup) + '</span></div></div>'
    + photoHTML(p, "detail-photo")
    + '<p class="source-note">写真の出典：<a href="' + wikiPageUrl(p) + '" target="_blank" rel="noopener">英語版Wikipedia「' + esc(p.wiki) + '」</a>'
    + '（撮影者・ライセンスはリンク先の画像ページで確認できます）</p>'
    + '<div class="action-row">' + toggleButtonsHTML(p) + '</div>'
    + '<dl class="fact-grid">'
    + '<div class="fact"><dt>場所</dt><dd>' + esc(p.country) + '・' + esc(p.city) + '</dd></div>'
    + '<div class="fact"><dt>時代</dt><dd>' + esc(p.era) + '</dd></div>'
    + '<div class="fact"><dt>様式</dt><dd>' + esc(p.style) + '</dd></div>'
    + '<div class="fact"><dt>素材</dt><dd>' + esc(p.materials.join("、")) + '</dd></div>'
    + '<div class="fact"><dt>地域</dt><dd>' + esc(p.region) + '</dd></div>'
    + '</dl>'
    + '<section class="section-card"><h2>どんな場所？</h2><p>' + esc(p.summary) + '</p>'
    + '<h2>気候・環境</h2><p>' + esc(p.climate) + '</p>'
    + '<h2>意味・役割</h2><p>' + esc(p.meaning || "") + '</p>'
    + '<h2>なぜこの形なのか</h2><p>' + esc(p.why) + '</p></section>'
    + '<section class="section-card"><h2>絵に使うポイント</h2><ul class="points">'
    + p.drawing.map(d => '<li>' + esc(d) + '</li>').join("") + '</ul>'
    + '<h3>色のパレット</h3><div class="palette">'
    + p.palette.map(c => '<div class="swatch"><div class="color" style="background:' + esc(c) + '"></div>' + esc(c) + '</div>').join("")
    + '</div>'
    + '<h3>タグ</h3><div class="tags">' + p.tags.map(t => '<span class="tag">' + esc(t) + '</span>').join("") + '</div>'
    + '</section>'
    + '<section class="section-card"><h2>自分のメモ</h2>'
    + '<label for="memo" style="font-weight:700">気づいたこと・描いてみたい構図など（この端末に自動保存）</label>'
    + '<textarea class="memo" id="memo" placeholder="例：屋根の反りを強めにすると一気に和風になる。夕方の朱と影の対比を試したい。">' + esc(memo) + '</textarea>'
    + '<p class="source-note" id="memo-status">' + (memo ? "保存済みのメモがあります。" : "まだメモはありません。") + '</p>'
    + '</section>'
    + '<p><a href="#/">← 場所一覧に戻る</a>　<a href="#/quiz">クイズで確かめる →</a></p>';

  bindToggleButtons(app, () => renderDetail(id));
  const memoEl = document.getElementById("memo");
  memoEl.addEventListener("input", () => {
    user.memos[p.id] = memoEl.value;
    saveUser();
    document.getElementById("memo-status").textContent = "保存しました（" + new Date().toLocaleTimeString("ja-JP") + "）";
  });
  observePhotos(app);
}

/* ---------- 様式の年表 ---------- */
const TIMELINE = [
  { period: "紀元前26世紀ごろ〜", name: "古代エジプト", desc: "石の巨大建築。ピラミッドや塔門のように、重く・大きく・永遠に残すことが信仰と王権の証明だった。装飾は浮彫と文字が中心。", examples: ["giza", "karnak"] },
  { period: "紀元前5世紀〜", name: "古代ギリシャ", desc: "柱と三角破風、比例の調和。ドリス式・イオニア式・コリント式という柱の「オーダー」が西洋建築の文法になった。", examples: ["parthenon"] },
  { period: "紀元前1世紀〜後4世紀", name: "古代ローマ", desc: "アーチ・ヴォールト・コンクリートで大空間を作る技術。神殿だけでなく闘技場や浴場など公共建築が発達した。", examples: ["colosseum", "pantheon"] },
  { period: "7世紀〜", name: "飛鳥・奈良の仏教建築／東アジアの木造建築", desc: "中国から伝わった木造の軸組と大きな屋根が、日本・韓国・中国でそれぞれ発展。深い軒は雨の多い気候への応答。", examples: ["horyuji", "todaiji", "bulguksa"] },
  { period: "6世紀〜", name: "ビザンツ建築", desc: "四角い平面の上に丸いドームを載せるペンデンティヴで、光に満ちた巨大空間を実現。モザイクの金色が天上世界を表す。", examples: ["hagia-sophia"] },
  { period: "7世紀〜（イスラム建築）", name: "イスラム建築", desc: "偶像を避け、幾何学・植物文様・書道の装飾が発達。中庭と水、ドームとミナレット、尖頭アーチが各地で多様に展開した。", examples: ["alhambra", "taj-mahal", "sheikh-zayed"] },
  { period: "9〜13世紀", name: "東南アジアの寺院建築", desc: "ヒンドゥー教と仏教の宇宙観を、塔の山として地上に再現。石の浮彫が神話を語り、ジャングルや水と一体になった景観が特徴。", examples: ["angkor-wat", "borobudur", "prambanan", "bagan"] },
  { period: "10〜12世紀", name: "ロマネスク", desc: "厚い石壁と半円アーチ、小さな窓。重く閉じた空間が特徴で、ゴシックへの助走になった。", examples: ["pisa"] },
  { period: "12〜15世紀", name: "ゴシック", desc: "尖頭アーチ・リブヴォールト・飛梁で壁を薄くし、ステンドグラスの光の空間を作った。高さへの志向が信仰と結びつく。", examples: ["chartres", "notre-dame"] },
  { period: "15〜16世紀", name: "ルネサンス", desc: "古代ギリシャ・ローマの比例と秩序を復活。ドームや柱のオーダーを理性的な幾何学で構成し直した。", examples: ["florence", "st-peters"] },
  { period: "16〜17世紀", name: "日本の城郭と装飾建築", desc: "戦国の要塞としての城と、平和な時代の権威を示す装飾。白漆喰・黒漆・朱と金の使い分けに政治と美意識が表れる。", examples: ["himeji", "matsumoto", "nikko", "shuri"] },
  { period: "17〜18世紀", name: "バロック／古典主義", desc: "絶対王政の威信を示す壮大な軸線と装飾。宮殿と幾何学庭園が、自然まで支配する王の力を可視化した。", examples: ["versailles", "st-peters"] },
  { period: "19世紀", name: "歴史主義と鉄の建築", desc: "中世への憧れを再現する城と、鉄骨という新素材の塔が同じ時代に並ぶ。過去の引用と技術革新が交差した世紀。", examples: ["neuschwanstein", "eiffel", "sagrada-familia"] },
  { period: "20世紀〜", name: "モダニズムと現代建築", desc: "コンクリート・鉄・ガラスで自由な形が可能になり、自然との一体化や彫刻的な造形など、場所ごとに思想が形になる。", examples: ["fallingwater", "sydney-opera", "tokyo-station"] }
];

function renderTimeline() {
  setActiveNav("timeline");
  app.innerHTML =
    '<h1>建築様式の年表</h1>'
    + '<p class="lead">様式は「流行」ではなく、宗教・権力・気候・素材・構造の条件が変わるたびに生まれた答えです。時代順に並べて、形の変化の理由を比べましょう。</p>'
    + '<ol class="timeline">'
    + TIMELINE.map(t =>
        '<li><div class="period">' + esc(t.period) + '</div><h3>' + esc(t.name) + '</h3>'
        + '<p>' + esc(t.desc) + '</p>'
        + '<div class="example-links">' + t.examples.filter(id => byId[id]).map(id =>
            '<a class="btn secondary small" href="#/place/' + id + '">' + esc(byId[id].name) + '</a>').join("")
        + '</div></li>').join("")
    + '</ol>';
}

/* ---------- クイズ ---------- */
let quiz = null;
function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
function newQuiz() {
  const place = PLACES[Math.floor(Math.random() * PLACES.length)];
  const mode = Math.random() < 0.5 ? "style" : "region";
  const correct = mode === "style" ? place.style : place.region;
  const pool = uniq(PLACES.map(p => mode === "style" ? p.style : p.region)).filter(v => v !== correct);
  const options = shuffle([correct, ...shuffle(pool).slice(0, 3)]);
  quiz = { place, mode, correct, options, answered: null };
}
function renderQuiz() {
  setActiveNav("quiz");
  if (!quiz) newQuiz();
  const p = quiz.place;
  const q = user.quiz;
  const rate = q.total ? Math.round(q.correct / q.total * 100) : 0;
  const question = quiz.mode === "style"
    ? "この場所の建築様式はどれでしょう？"
    : "この場所がある地域はどこでしょう？";
  const hints = [p.era, "素材：" + p.materials.join("、"), "気候：" + p.climate, p.drawing[0]];

  let feedback = "";
  if (quiz.answered !== null) {
    const ok = quiz.answered === quiz.correct;
    feedback = '<div class="feedback ' + (ok ? "ok" : "ng") + '">'
      + (ok ? "正解！" : "残念、正解は「" + esc(quiz.correct) + "」でした。")
      + '<br>この場所は <a href="#/place/' + p.id + '">' + esc(p.name) + '</a>（'
      + esc(p.country) + '・' + esc(p.city) + '／' + esc(p.style) + '）です。'
      + '<br><strong>なぜこの形？</strong> ' + esc(p.why)
      + '</div>'
      + '<div class="action-row"><button type="button" class="btn" id="quiz-next">次の問題へ</button>'
      + '<a class="btn secondary" href="#/place/' + p.id + '">この場所を詳しく見る</a></div>';
  }

  app.innerHTML =
    '<h1>様式・地域クイズ</h1>'
    + '<p class="lead">写真とヒントから、様式や地域を当てましょう。写真が表示されないときはヒントだけで考えられます。</p>'
    + '<p><span class="score">成績：' + q.correct + ' 問正解 / ' + q.total + ' 問中（正答率 ' + rate + '%）</span></p>'
    + '<section class="section-card">'
    + photoHTML(p, "quiz-photo")
    + '<h2>' + question + '</h2>'
    + '<ul class="points">' + hints.map(h => '<li>' + esc(h) + '</li>').join("") + '</ul>'
    + '<div class="quiz-options">'
    + quiz.options.map(opt => {
        let cls = "btn";
        if (quiz.answered !== null) {
          if (opt === quiz.correct) cls += " correct";
          else if (opt === quiz.answered) cls += " wrong";
        }
        return '<button type="button" class="' + cls + '" data-quiz-option="' + esc(opt) + '"'
          + (quiz.answered !== null ? " disabled" : "") + '>' + esc(opt) + '</button>';
      }).join("")
    + '</div>'
    + feedback
    + '</section>';

  app.querySelectorAll("[data-quiz-option]").forEach(btn => {
    btn.addEventListener("click", () => {
      if (quiz.answered !== null) return;
      quiz.answered = btn.getAttribute("data-quiz-option");
      user.quiz.total += 1;
      if (quiz.answered === quiz.correct) user.quiz.correct += 1;
      saveUser();
      renderQuiz();
    });
  });
  const next = document.getElementById("quiz-next");
  if (next) next.addEventListener("click", () => { newQuiz(); renderQuiz(); });
  observePhotos(app);
}

/* ---------- マイデータ ---------- */
function renderData() {
  setActiveNav("data");
  const favs = PLACES.filter(p => isFav(p.id));
  const learned = PLACES.filter(p => isLearned(p.id));
  const memoPlaces = PLACES.filter(p => (user.memos[p.id] || "").trim());
  const linkList = list => list.length
    ? '<div class="example-links">' + list.map(p =>
        '<a class="btn secondary small" href="#/place/' + p.id + '">' + esc(p.name) + '</a>').join("") + '</div>'
    : '<p class="meta">まだありません。</p>';

  app.innerHTML =
    '<h1>マイデータ</h1>'
    + '<p class="lead">お気に入り・学習済み・メモ・クイズ成績は、この端末のブラウザ内だけに保存されています。別の端末へ移すときは、ここで書き出して読み込んでください。</p>'
    + '<section class="section-card"><h2>お気に入り（' + favs.length + 'か所）</h2>' + linkList(favs)
    + '<h2>学習済み（' + learned.length + ' / ' + PLACES.length + 'か所）</h2>' + linkList(learned)
    + '<h2>メモがある場所（' + memoPlaces.length + 'か所）</h2>' + linkList(memoPlaces)
    + '<h2>クイズ成績</h2><p>' + user.quiz.correct + ' 問正解 / ' + user.quiz.total + ' 問中</p></section>'
    + '<section class="section-card"><h2>書き出し・読み込み</h2>'
    + '<div class="action-row">'
    + '<button type="button" class="btn" id="export-btn">マイデータをJSONで書き出す</button>'
    + '<label class="btn secondary" for="import-file" style="cursor:pointer">JSONファイルを読み込む</label>'
    + '<input type="file" id="import-file" accept="application/json,.json" hidden>'
    + '</div>'
    + '<p class="source-note" id="data-status">読み込むと、今のマイデータはファイルの内容に置き換わります。</p>'
    + '<h2>リセット</h2>'
    + '<button type="button" class="btn secondary" id="reset-btn">マイデータをすべて消す</button>'
    + '</section>';

  document.getElementById("export-btn").addEventListener("click", () => {
    const blob = new Blob([JSON.stringify(user, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "world-places-study-mydata.json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    document.getElementById("data-status").textContent = "書き出しました。ダウンロードフォルダを確認してください。";
  });
  document.getElementById("import-file").addEventListener("change", e => {
    const file = e.target.files[0];
    if (!file) return;
    file.text().then(text => {
      const d = JSON.parse(text);
      user = {
        favorites: Array.isArray(d.favorites) ? d.favorites.filter(id => byId[id]) : [],
        learned: Array.isArray(d.learned) ? d.learned.filter(id => byId[id]) : [],
        memos: d.memos && typeof d.memos === "object" ? d.memos : {},
        quiz: d.quiz && typeof d.quiz === "object"
          ? { correct: Number(d.quiz.correct) || 0, total: Number(d.quiz.total) || 0 }
          : { correct: 0, total: 0 }
      };
      saveUser();
      renderData();
      document.getElementById("data-status").textContent = "読み込みました。";
    }).catch(() => {
      document.getElementById("data-status").textContent = "読み込めませんでした。書き出したJSONファイルか確認してください。";
    });
  });
  document.getElementById("reset-btn").addEventListener("click", () => {
    if (!confirm("お気に入り・学習済み・メモ・クイズ成績をすべて消します。よろしいですか？")) return;
    user = { favorites: [], learned: [], memos: {}, quiz: { correct: 0, total: 0 } };
    saveUser();
    renderData();
  });
}

/* ---------- ルーティング ---------- */
function route() {
  const hash = location.hash || "#/";
  const placeMatch = hash.match(/^#\/place\/([\w-]+)$/);
  if (placeMatch) renderDetail(placeMatch[1]);
  else if (hash === "#/timeline") renderTimeline();
  else if (hash === "#/quiz") renderQuiz();
  else if (hash === "#/data") renderData();
  else renderHome();
  window.scrollTo(0, 0);
}
window.addEventListener("hashchange", route);
route();

/* ---------- PWA（オフライン用のService Worker） ---------- */
if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("sw.js").catch(() => { /* 登録失敗でも通常表示は可能 */ });
  });
}
