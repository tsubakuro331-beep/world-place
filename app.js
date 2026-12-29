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
        p.materials.join(" "), p.tags.join(" "), p.drawing.join(" "),
        (p.seasons || []).map(x => x.label + " " + x.text).join(" "),
        (p.deepWhy || []).map(x => x.label + " " + x.text).join(" ")].join(" ").toLowerCase();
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
    + '<h2 class="study-heading">今日の1か所の資料（下に全部あります）</h2>'
    + deepWhyHTML(today)
    + mapHTML(today)
    + seasonsHTML(today)

    + questBannerHTML()
    + todayReviewHTML()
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
    + deepWhyHTML(p)
    + mapHTML(p)
    + galleryHTML(p)
    + seasonsHTML(p)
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
  bindGallery(app);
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
    + '<h2>クイズ成績</h2><p>' + user.quiz.correct + ' 問正解 / ' + user.quiz.total + ' 問中</p>'
    + '<h2>デイリークエスト</h2><p>クリアした場所 ' + questClearedIds().length + ' / ' + PLACES.length
    + 'か所、記録 ' + quest.history.length + '件、連続クリア ' + questStreak() + '日</p>'
    + '<div class="action-row"><a class="btn secondary" href="#/quest">クエストと復習へ</a></div></section>'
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
    const blob = new Blob([JSON.stringify({ ...user, quest }, null, 2)], { type: "application/json" });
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
      if (d.quest && typeof d.quest === "object") {
        quest = {
          version: 1,
          current: d.quest.current && Array.isArray(d.quest.current.ids) ? d.quest.current : null,
          history: Array.isArray(d.quest.history) ? d.quest.history.filter(h => byId[h.id]) : [],
          reviews: d.quest.reviews && typeof d.quest.reviews === "object" ? d.quest.reviews : {},
          completionDates: Array.isArray(d.quest.completionDates) ? d.quest.completionDates : []
        };
        saveQuest();
      }
      saveUser();
      renderData();
      document.getElementById("data-status").textContent = "読み込みました。";
    }).catch(() => {
      document.getElementById("data-status").textContent = "読み込めませんでした。書き出したJSONファイルか確認してください。";
    });
  });
  document.getElementById("reset-btn").addEventListener("click", () => {
    if (!confirm("お気に入り・学習済み・メモ・クイズ成績・クエスト記録をすべて消します。よろしいですか？")) return;
    user = { favorites: [], learned: [], memos: {}, quiz: { correct: 0, total: 0 } };
    quest = { version: 1, current: null, history: [], reviews: {}, completionDates: [] };
    saveUser(); saveQuest();
    renderData();
  });
}


/* ---------- 地図・ギャラリー・季節 ---------- */
function mapHTML(place) {
  if (typeof place.lat !== "number" || typeof place.lon !== "number") return "";
  const d = 0.07; /* ズームアウト: 周辺の街・地形・海岸まで見える範囲 */
  const bbox = [place.lon - d, place.lat - d * 0.7, place.lon + d, place.lat + d * 0.7]
    .map(v => v.toFixed(5)).join(",");
  const embed = "https://www.openstreetmap.org/export/embed.html?bbox=" + bbox
    + "&layer=mapnik&marker=" + place.lat + "," + place.lon;
  const link = "https://www.openstreetmap.org/?mlat=" + place.lat + "&mlon=" + place.lon
    + "#map=11/" + place.lat + "/" + place.lon;
  return '<section class="section-card"><h2>地図上の場所</h2>'
    + '<p class="meta">' + esc(place.country) + '・' + esc(place.city) + '（' + esc(place.region)
    + '）／緯度 ' + place.lat.toFixed(4) + '、経度 ' + place.lon.toFixed(4) + '</p>'
    + '<iframe class="map-frame" title="' + esc(place.name) + 'の地図" loading="lazy" src="' + embed + '"></iframe>'
    + '<p><a class="btn secondary small" href="' + link + '" target="_blank" rel="noopener">大きな地図で開く（OpenStreetMap）</a></p>'
    + '</section>';
}
function galleryHTML(place) {
  const imgs = Array.isArray(place.imgs) ? place.imgs : [];
  if (!imgs.length) return "";
  return '<section class="section-card"><h2>建物のクローズアップ</h2>'
    + '<p class="meta">特徴のある部分の写真です。タップすると大きく表示されます。</p>'
    + '<div class="gallery">'
    + imgs.map((u, i) =>
        '<button type="button" class="gallery-item" data-gallery="' + esc(u) + '" aria-label="'
        + esc(place.name) + 'のクローズアップ写真' + (i + 1) + 'を大きく表示">'
        + '<img src="' + esc(u) + '" alt="' + esc(place.name) + 'のクローズアップ写真' + (i + 1)
        + '" loading="lazy" referrerpolicy="no-referrer"></button>').join("")
    + '</div></section>';
}
function seasonsHTML(place) {
  const ss = Array.isArray(place.seasons) ? place.seasons : [];
  if (!ss.length) return "";
  return '<section class="section-card"><h2>季節による違い</h2><div class="seasons">'
    + ss.map(s => '<div class="season"><span class="season-label">' + esc(s.label) + '</span><p>'
        + esc(s.text) + '</p></div>').join("")
    + '</div></section>';
}
function deepWhyHTML(place) {
  const dd = Array.isArray(place.deepWhy) ? place.deepWhy : [];
  if (!dd.length) return "";
  return '<section class="section-card"><h2>なぜこう建てたのか（深掘り）</h2>'
    + '<p class="meta">建てた人たちが何に困り、どう工夫して、その結果どう見えるようになったか。</p>'
    + '<div class="deepwhy">'
    + dd.map((d, i) => '<div class="deepwhy-part"><span class="deepwhy-label">'
        + (i + 1) + '. ' + esc(d.label) + '</span><p>' + esc(d.text) + '</p></div>').join("")
    + '</div></section>';
}
function drawingHTML(place) {
  return '<section class="section-card"><h2>絵に使うポイント</h2><ul class="points">'
    + place.drawing.map(d => '<li>' + esc(d) + '</li>').join("") + '</ul>'
    + '<h3>色のパレット</h3><div class="palette">'
    + place.palette.map(c => '<div class="swatch"><div class="color" style="background:' + esc(c) + '"></div>' + esc(c) + '</div>').join("")
    + '</div></section>';
}
/* クエスト/復習画面の下に出す資料一式（詳しく見るを押さなくてよい）。
   穴埋めの出典文（気候・意味・なぜこの形）の全文は、クイズ完了後に表示される。 */
function studySectionsHTML(place) {
  return '<h2 class="study-heading">この場所の資料（下に全部あります）</h2>'
    + deepWhyHTML(place)
    + mapHTML(place)
    + galleryHTML(place)
    + seasonsHTML(place)
    + drawingHTML(place);
}
function bindGallery(root) {
  root.querySelectorAll("[data-gallery]").forEach(btn => {
    btn.addEventListener("click", () => openLightbox(btn.getAttribute("data-gallery")));
  });
}
function openLightbox(url) {
  closeLightbox();
  const big = url.replace(/\/\d+px-/, "/1280px-");
  const ov = document.createElement("div");
  ov.className = "lightbox";
  ov.id = "lightbox";
  ov.innerHTML = '<button type="button" class="btn lightbox-close" id="lightbox-close">閉じる ✕</button>'
    + '<img src="' + esc(big) + '" alt="拡大写真" referrerpolicy="no-referrer">'
    + '<a class="btn secondary small" href="' + esc(url) + '" target="_blank" rel="noopener">元の画像を開く</a>';
  document.body.appendChild(ov);
  ov.addEventListener("click", e => { if (e.target === ov) closeLightbox(); });
  document.getElementById("lightbox-close").addEventListener("click", closeLightbox);
}
function closeLightbox() {
  const ov = document.getElementById("lightbox");
  if (ov) ov.remove();
}

/* ---------- デイリークエスト・復習 ---------- */
const QUEST_KEY = "world-places-study-quest-v1";
function loadQuest() {
  try {
    const raw = localStorage.getItem(QUEST_KEY);
    if (raw) {
      const d = JSON.parse(raw);
      if (d && typeof d === "object") return {
        version: 1,
        current: d.current && Array.isArray(d.current.ids) ? d.current : null,
        history: Array.isArray(d.history) ? d.history : [],
        reviews: d.reviews && typeof d.reviews === "object" ? d.reviews : {},
        completionDates: Array.isArray(d.completionDates) ? d.completionDates : []
      };
    }
  } catch (e) { /* 破損時は初期化 */ }
  return { version: 1, current: null, history: [], reviews: {}, completionDates: [] };
}
let quest = loadQuest();
function saveQuest() {
  try { localStorage.setItem(QUEST_KEY, JSON.stringify(quest)); } catch (e) { /* 無視 */ }
}
function dateStr(d) {
  d = d || new Date();
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0")
    + "-" + String(d.getDate()).padStart(2, "0");
}
function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function seededRng(seed) {
  let a = hashStr(String(seed));
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
function seededShuffle(arr, seed) {
  const a = arr.slice();
  const rnd = seededRng(seed);
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
function questClearedIds() {
  return uniq(quest.history.map(h => h.id)).filter(id => byId[id]);
}
function pickQuestIds(today) {
  const cleared = new Set(questClearedIds());
  const uncleared = PLACES.filter(p => !cleared.has(p.id)).map(p => p.id);
  const done = PLACES.filter(p => cleared.has(p.id)).map(p => p.id);
  const ids = seededShuffle(uncleared, "quest-" + today + "-" + cleared.size).slice(0, 3);
  if (ids.length < 3) {
    ids.push(...seededShuffle(done, "quest-review-" + today).slice(0, 3 - ids.length));
  }
  return ids;
}
/* ルール: 3つ全部クリアするまで次のセットは来ない（持ち越し）。
   全部クリアした当日は完了表示で、新しいセットは翌日から。 */
function ensureQuest(today) {
  today = today || dateStr();
  const cur = quest.current;
  if (cur && cur.ids.length) {
    const allCleared = cur.ids.every(id => cur.cleared && cur.cleared[id]);
    if (!allCleared) return cur;
    if (cur.completedDate === today) return cur;
    if (cur.completedDate && cur.completedDate < today) {
      quest.current = { assignedDate: today, ids: pickQuestIds(today), cleared: {}, completedDate: null };
      saveQuest();
      return quest.current;
    }
    return cur;
  }
  quest.current = { assignedDate: today, ids: pickQuestIds(today), cleared: {}, completedDate: null };
  saveQuest();
  return quest.current;
}
function questProgress() {
  const cur = ensureQuest();
  const clearedCount = cur.ids.filter(id => cur.cleared && cur.cleared[id]).length;
  return { cur, clearedCount, remaining: cur.ids.length - clearedCount,
           allCleared: clearedCount === cur.ids.length };
}
function questStreak() {
  const dates = new Set(quest.completionDates);
  let streak = 0;
  const d = new Date();
  if (!dates.has(dateStr(d))) d.setDate(d.getDate() - 1);
  while (dates.has(dateStr(d))) { streak++; d.setDate(d.getDate() - 1); }
  return streak;
}
function updateQuestBadge() {
  const el = document.querySelector('[data-nav="quest"]');
  if (!el) return;
  const p = questProgress();
  el.textContent = p.allCleared ? "デイリークエスト ✓" : "デイリークエスト（残り" + p.remaining + "）";
}

/* 穴埋め生成: 大事な言葉を3つ隠す */
const CLOZE_KEYWORDS = [
  "宗教","信仰","神","仏教","ヒンドゥー","イスラム","キリスト教","神社","寺院","教会","モスク","大聖堂",
  "権力","王権","皇帝","王","大名","将軍","幕府","国家","威信","象徴","政治","統治",
  "防御","要塞","城壁","石垣","堀","守る","敵","軍事","砦",
  "交易","貿易","港","商人","市場","街道","宿場","巡礼","参拝",
  "気候","砂漠","雪","雨","モンスーン","乾燥","湿気","台風","風","日差し","寒さ","暑さ","霧","潮","海","山","川","湖","森","ジャングル","平原","丘","崖","島",
  "木材","石","レンガ","大理石","漆喰","瓦","茅","金箔","朱","白","黒","赤","青","金",
  "屋根","塔","ドーム","アーチ","柱","窓","壁","門","回廊","中庭","庭園","水路","噴水","階段","彫刻","装飾","浮彫","モザイク","ステンドグラス","鳥居","天守","ミナレット","尖塔","鐘楼",
  "墓","霊廟","宮殿","居城","住まい","集落","旧市街","楽園","宇宙","天","永遠","功徳","祈り","儀礼","祭り","生活","養蚕","農業","漁業"
];
function clozeCandidates(place) {
  const sections = [
    { label: "気候・環境", text: place.climate || "" },
    { label: "意味・役割", text: place.meaning || "" },
    { label: "なぜこの形なのか", text: place.why || "" }
  ];
  /* 季節・深掘りはクエスト画面の下に資料として表示されるため、穴埋めの出典にはしない */
  const terms = new Map();
  const add = (term, weight) => {
    term = String(term || "").replace(/（.*?）/g, "").trim();
    if (term.length < 1) return;
    if (!terms.has(term) || terms.get(term) < weight) terms.set(term, weight);
  };
  CLOZE_KEYWORDS.forEach(k => add(k, 10 + Math.min(k.length, 4)));
  (place.materials || []).forEach(m => add(m, 14));
  (place.tags || []).forEach(t => add(t, 8));
  String(place.style || "").split(/[・\s／/]+/).forEach(t => add(t, 7));
  const found = [];
  sections.forEach((sec, si) => {
    terms.forEach((weight, term) => {
      const idx = sec.text.indexOf(term);
      if (idx >= 0) found.push({ term, section: si, index: idx, weight });
    });
  });
  return { sections, found };
}
function buildCloze(place, seed) {
  const { sections, found } = clozeCandidates(place);
  const rnd = seededRng(seed);
  const scored = found.map(f => ({ ...f, score: f.weight + f.term.length * 3 - (f.term.length === 1 ? 9 : 0) + rnd() * 6 }))
    .sort((a, b) => b.score - a.score);
  const chosen = [];
  const usedTerms = new Set();
  const usedSections = new Set();
  /* まず別セクションから1つずつ、大事な言葉を優先 */
  for (const f of scored) {
    if (chosen.length >= 3) break;
    if (usedTerms.has(f.term) || usedSections.has(f.section)) continue;
    if (chosen.some(c => c.section === f.section
        && Math.abs(c.index - f.index) < Math.max(c.term.length, f.term.length))) continue;
    chosen.push(f); usedTerms.add(f.term); usedSections.add(f.section);
  }
  for (const f of scored) {
    if (chosen.length >= 3) break;
    if (usedTerms.has(f.term)) continue;
    if (chosen.some(c => c.section === f.section
        && Math.abs(c.index - f.index) < Math.max(c.term.length, f.term.length) + 2)) continue;
    chosen.push(f); usedTerms.add(f.term);
  }
  chosen.sort((a, b) => a.section - b.section || a.index - b.index);
  const blanks = chosen.map((c, i) => ({ n: i + 1, term: c.term, section: c.section, index: c.index }));
  /* 選択肢: 正解3つ + 紛らわしい言葉5つ */
  const answerSet = new Set(blanks.map(b => b.term));
  const distractorPool = uniq([
    ...CLOZE_KEYWORDS,
    ...PLACES.flatMap(p => p.materials || []),
    ...PLACES.flatMap(p => p.tags || [])
  ].map(t => String(t).replace(/（.*?）/g, "").trim()))
    .filter(t => t && !answerSet.has(t)
      && !sections.some(s => s.text.includes(t)));
  const distractors = seededShuffle(distractorPool, seed + "-distractors").slice(0, 5);
  const bank = seededShuffle([...blanks.map(b => b.term), ...distractors], seed + "-bank");
  return { sections, blanks, bank };
}
function clozeSectionHTML(cloze, si, filled) {
  const sec = cloze.sections[si];
  const blanksHere = cloze.blanks.filter(b => b.section === si)
    .sort((a, b) => a.index - b.index);
  if (!blanksHere.length) return "";
  let html = "", pos = 0;
  blanksHere.forEach(b => {
    html += esc(sec.text.slice(pos, b.index));
    const val = filled[b.n];
    html += '<button type="button" class="blank' + (val ? " filled" : "") + '" data-blank="' + b.n + '"'
      + (val ? " disabled" : "") + '>' + (val ? esc(val) : "【　" + b.n + "　】") + '</button>';
    pos = b.index + b.term.length;
  });
  html += esc(sec.text.slice(pos));
  return '<div class="cloze-section"><span class="cloze-label">' + esc(sec.label) + '</span><p>' + html + '</p></div>';
}

/* クエスト/復習のプレイ画面（共通） */
let playSession = null;
function renderPlay(place, mode) {
  /* mode: "quest" | "review" */
  setActiveNav("quest");
  const seed = mode === "quest"
    ? "cloze-" + quest.current.assignedDate + "-" + place.id
    : "review-" + dateStr() + "-" + place.id + "-"
      + ((quest.reviews[place.id] || {}).count || 0);
  if (!playSession || playSession.placeId !== place.id || playSession.mode !== mode
      || playSession.seed !== seed) {
    playSession = { placeId: place.id, mode, seed,
      cloze: buildCloze(place, seed), filled: {}, selected: 1,
      mistakes: 0, message: "", done: false };
  }
  const s = playSession;
  const allFilled = s.cloze.blanks.every(b => s.filled[b.n]);
  if (!allFilled && s.filled[s.selected]) {
    const next = s.cloze.blanks.find(b => !s.filled[b.n]);
    if (next) s.selected = next.n;
  }
  const usedTerms = new Set(Object.values(s.filled));
  const title = mode === "quest" ? "デイリークエスト" : "ランダム復習";

  app.innerHTML =
    '<p><a href="#/quest">← クエスト一覧に戻る</a></p>'
    + '<h1>' + title + '：' + esc(place.name) + '</h1>'
    + '<p class="lead">大事な言葉が3つ隠れています。下の言葉カードから、空欄に入るものを選んでください。空欄をタップすると選ぶ場所を変えられます。</p>'
    + photoHTML(place, "detail-photo")
    + '<p class="meta">' + esc(place.country) + '・' + esc(place.city) + '／' + esc(place.era)
    + '／' + esc(place.style) + '／素材：' + esc(place.materials.join("、")) + '</p>'
    + '<section class="section-card">'
    + s.cloze.sections.map((sec, si) => clozeSectionHTML(s.cloze, si, s.filled)).join("")
    + (s.message ? '<div class="feedback ' + (s.messageOk ? "ok" : "ng") + '">' + esc(s.message) + '</div>' : "")
    + (allFilled
        ? '<div class="feedback ok">全部埋まった！下の全文と見比べて、気づいたことをメモしてクリアしよう。</div>'
          + '<h3>全文</h3>'
          + s.cloze.sections.filter((sec, si) => s.cloze.blanks.some(b => b.section === si))
              .map(sec => '<div class="cloze-section"><span class="cloze-label">' + esc(sec.label)
                + '</span><p>' + esc(sec.text) + '</p></div>').join("")
          + '<label for="quest-memo" style="font-weight:700">メモ（絵に使うなら何を真似したい？気候と意味が形にどう出ている？）</label>'
          + '<textarea class="memo" id="quest-memo" placeholder="例：雪が多いから屋根が急。自分の雪国の村にもこの角度を使う。"></textarea>'
          + '<div class="action-row"><button type="button" class="btn" id="quest-clear" disabled>'
          + (mode === "quest" ? "クリアする" : "復習を完了する") + '</button>'
          + '<span class="meta" id="memo-hint">メモを3文字以上書くとクリアできます。</span></div>'
        : '<h3>言葉カード（空欄【' + s.selected + '】に入れる言葉を選んでね）</h3>'
          + '<div class="word-bank">'
          + s.cloze.bank.map(term =>
              '<button type="button" class="chip" data-chip="' + esc(term) + '"'
              + (usedTerms.has(term) ? " disabled" : "") + '>' + esc(term) + '</button>').join("")
          + '</div>'
          + '<p class="meta">進み具合：' + Object.keys(s.filled).length + ' / ' + s.cloze.blanks.length
          + '　間違えた回数：' + s.mistakes + '</p>')
    + '</section>'
    + studySectionsHTML(place)
    + '<p><a href="#/quest">← クエスト一覧に戻る</a></p>';

  app.querySelectorAll("[data-blank]").forEach(btn => {
    btn.addEventListener("click", () => {
      s.selected = Number(btn.getAttribute("data-blank"));
      s.message = "";
      renderPlay(place, mode);
    });
  });
  app.querySelectorAll("[data-chip]").forEach(btn => {
    btn.addEventListener("click", () => {
      const term = btn.getAttribute("data-chip");
      const blank = s.cloze.blanks.find(b => b.n === s.selected);
      if (!blank || s.filled[blank.n]) return;
      if (term === blank.term) {
        s.filled[blank.n] = term;
        s.message = "正解！「" + term + "」が入った。";
        s.messageOk = true;
      } else {
        s.mistakes += 1;
        s.message = "「" + term + "」はここじゃないみたい。文の前後を読んで、もう一度考えてみよう。";
        s.messageOk = false;
      }
      renderPlay(place, mode);
    });
  });
  if (allFilled) {
    const memoEl = document.getElementById("quest-memo");
    const clearBtn = document.getElementById("quest-clear");
    memoEl.addEventListener("input", () => {
      clearBtn.disabled = memoEl.value.trim().length < 3;
    });
    clearBtn.addEventListener("click", () => {
      completePlay(place, mode, memoEl.value.trim());
    });
  }
  bindGallery(app);
  observePhotos(app);
}
function completePlay(place, mode, memo) {
  const today = dateStr();
  if (memo) {
    const prev = (user.memos[place.id] || "").trim();
    user.memos[place.id] = prev && prev !== memo ? prev + "\n（" + today + "）" + memo : memo;
  }
  if (!isLearned(place.id)) user.learned.push(place.id);
  saveUser();
  if (mode === "quest") {
    const already = questClearedIds().includes(place.id);
    quest.history.push({ id: place.id, date: today, memo, review: already });
    const cur = ensureQuest(today);
    cur.cleared = cur.cleared || {};
    cur.cleared[place.id] = today;
    if (cur.ids.every(id => cur.cleared[id]) && !cur.completedDate) {
      cur.completedDate = today;
      if (!quest.completionDates.includes(today)) quest.completionDates.push(today);
    }
  } else {
    const r = quest.reviews[place.id] || { count: 0, last: null };
    r.count += 1; r.last = today;
    quest.reviews[place.id] = r;
    quest.history.push({ id: place.id, date: today, memo, review: true });
  }
  saveQuest();
  playSession = null;
  updateQuestBadge();
  location.hash = "#/quest";
  if (location.hash === "#/quest") renderQuest();
}

function questStatusOf(cur, id, idx) {
  if (cur.cleared && cur.cleared[id]) return "cleared";
  const firstOpen = cur.ids.findIndex(x => !(cur.cleared && cur.cleared[x]));
  return idx === firstOpen ? "active" : "locked";
}
function renderQuest() {
  setActiveNav("quest");
  updateQuestBadge();
  const { cur, clearedCount, remaining, allCleared } = questProgress();
  const clearedIds = questClearedIds();
  const streak = questStreak();
  const history = quest.history.slice().reverse();

  app.innerHTML =
    '<h1>デイリークエスト</h1>'
    + '<p class="lead">1日3か所。3つ全部クリアするまで次のセットは来ません（持ち越し）。順番に1つずつ開きます。穴埋めを全部埋めて、メモを書いたらクリアです。</p>'
    + '<section class="section-card quest-banner">'
    + '<strong>' + (allCleared
        ? (cur.completedDate === dateStr() ? "今日のクエスト完了！次の3か所は明日来ます。" : "クエスト完了済み")
        : "今日のクエスト " + clearedCount + " / " + cur.ids.length + "（残り" + remaining + "か所）")
    + '</strong>'
    + '<div class="progress-wrap" style="margin-top:8px"><div class="progress-bar" style="width:'
    + Math.round(clearedCount / cur.ids.length * 100) + '%"></div></div>'
    + '<p class="meta">連続クリア日数：' + streak + '日　／　これまでクリアした場所：'
    + clearedIds.length + ' / ' + PLACES.length + 'か所　／　セット完了：'
    + quest.completionDates.length + '回</p>'
    + '</section>'
    + '<div class="grid">'
    + cur.ids.map((id, idx) => {
        const p = byId[id];
        const st = questStatusOf(cur, id, idx);
        const wasClearedBefore = quest.history.some(h => h.id === id && !cur.cleared[id]);
        const label = st === "cleared" ? "✓ クリア済み"
          : st === "active" ? (clearedIds.includes(id) ? "挑戦中（復習クエスト）" : "挑戦中")
          : "🔒 ロック中（前のクエストをクリアすると開きます）";
        return '<article class="card' + (st === "locked" ? " locked" : "") + '">'
          + photoHTML(p)
          + '<div class="card-body"><h3>' + (idx + 1) + '. ' + esc(p.name) + '</h3>'
          + '<div class="meta">' + esc(p.country) + '・' + esc(p.city) + '／' + esc(p.style) + '</div>'
          + '<div class="badges"><span class="badge' + (st === "cleared" ? " style" : "") + '">' + label + '</span>'
          + (wasClearedBefore && st !== "cleared" ? '<span class="badge">復習</span>' : "") + '</div>'
          + '<div class="card-actions">'
          + (st === "active" ? '<a class="btn" href="#/quest/' + id + '">クエストに挑戦する</a>' : "")
          + (st === "cleared" ? '<a class="btn secondary" href="#/place/' + id + '">詳細を見る</a>' : "")
          + (st === "locked" ? '<span class="meta">まずは' + (idx) + '番目をクリアしよう</span>' : "")
          + '</div></div></article>';
      }).join("")
    + '</div>'
    + '<section class="section-card"><h2>復習</h2>'
    + (clearedIds.length
        ? '<p>これまでクリアした' + clearedIds.length + 'か所からランダムに1か所出題します。穴埋めの言葉は毎回変わることがあります。</p>'
          + '<div class="action-row"><button type="button" class="btn" id="review-btn">ランダム復習をはじめる</button></div>'
        : '<p>まだクリアした場所がありません。最初のクエストをクリアすると、ここから復習できるようになります。</p>')
    + '</section>'
    + '<section class="section-card"><h2>クリアした場所の記録（' + history.length + '件）</h2>'
    + (history.length
        ? '<ul class="history-list">' + history.map(h => {
            const p = byId[h.id];
            if (!p) return "";
            return '<li><a href="#/place/' + p.id + '">' + esc(p.name) + '</a>'
              + ' <span class="meta">' + esc(h.date) + (h.review ? "／復習" : "") + '</span>'
              + (h.memo ? '<div class="history-memo">メモ：' + esc(h.memo) + '</div>' : "")
              + '</li>';
          }).join("") + '</ul>'
        : '<p class="meta">まだ記録がありません。</p>')
    + '</section>';

  const rb = document.getElementById("review-btn");
  if (rb) rb.addEventListener("click", () => {
    const ids = questClearedIds();
    if (!ids.length) return;
    const pick = ids[Math.floor(Math.random() * ids.length)];
    playSession = null;
    location.hash = "#/review/" + pick;
  });
  observePhotos(app);
}
function todayReviewPlace() {
  const ids = questClearedIds();
  if (!ids.length) return null;
  const shuffled = seededShuffle(ids, "today-review-" + dateStr());
  return byId[shuffled[0]];
}
function questBannerHTML() {
  const { cur, clearedCount, remaining, allCleared } = questProgress();
  const activeId = cur.ids.find(id => !(cur.cleared && cur.cleared[id]));
  return '<section class="section-card quest-banner" aria-label="デイリークエスト">'
    + '<strong>デイリークエスト：' + (allCleared
        ? "今日の3か所クリア完了！次のセットは明日。"
        : clearedCount + " / " + cur.ids.length + " クリア（残り" + remaining + "か所）")
    + '</strong>'
    + '<div class="progress-wrap" style="margin-top:8px"><div class="progress-bar" style="width:'
    + Math.round(clearedCount / cur.ids.length * 100) + '%"></div></div>'
    + '<div class="action-row">'
    + (activeId ? '<a class="btn" href="#/quest/' + activeId + '">次のクエストに挑戦する（'
        + esc(byId[activeId].name) + '）</a>' : "")
    + '<a class="btn secondary" href="#/quest">クエスト一覧と復習</a></div>'
    + '</section>';
}
function todayReviewHTML() {
  const p = todayReviewPlace();
  if (!p) {
    return '<section class="section-card" aria-label="今日の復習"><h2 style="margin-top:0">今日の復習</h2>'
      + '<p>まだクリアした場所がないので、復習はこれから。まずはデイリークエストを1か所クリアしてみよう。</p>'
      + '<div class="action-row"><a class="btn" href="#/quest">デイリークエストへ</a></div></section>';
  }
  const last = quest.history.filter(h => h.id === p.id).slice(-1)[0];
  return '<section class="section-card today" aria-label="今日の復習">'
    + photoHTML(p)
    + '<div class="today-body"><span class="today-label">今日の復習</span>'
    + '<h2 style="border:none;padding:0;margin:.4em 0"><a href="#/place/' + p.id + '">' + esc(p.name) + '</a></h2>'
    + '<div class="meta">' + esc(p.country) + '・' + esc(p.city) + '／' + esc(p.style)
    + (last ? '／前回クリア：' + esc(last.date) : "") + '</div>'
    + '<p>' + esc(p.summary) + '</p>'
    + (last && last.memo ? '<p><strong>自分のメモ：</strong>' + esc(last.memo) + '</p>' : "")
    + '<div class="action-row"><a class="btn" href="#/review/' + p.id + '">穴埋めで復習する</a>'
    + '<a class="btn secondary" href="#/place/' + p.id + '">詳細を見る</a></div>'
    + '</div></section>';
}

/* ---------- ルーティング ---------- */
function route() {
  const hash = location.hash || "#/";
  const placeMatch = hash.match(/^#\/place\/([\w-]+)$/);
  const questMatch = hash.match(/^#\/quest\/([\w-]+)$/);
  const reviewMatch = hash.match(/^#\/review\/([\w-]+)$/);
  updateQuestBadge();
  if (placeMatch) renderDetail(placeMatch[1]);
  else if (hash === "#/quest") renderQuest();
  else if (questMatch && byId[questMatch[1]]) {
    const cur = ensureQuest();
    const idx = cur.ids.indexOf(questMatch[1]);
    if (idx >= 0 && questStatusOf(cur, questMatch[1], idx) === "active") renderPlay(byId[questMatch[1]], "quest");
    else renderQuest();
  }
  else if (reviewMatch && byId[reviewMatch[1]]) {
    if (questClearedIds().includes(reviewMatch[1])) renderPlay(byId[reviewMatch[1]], "review");
    else renderQuest();
  }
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
