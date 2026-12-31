// 煩悩除夜 メインアプリケーション制御
import {
  filterItemsByYear,
  getDemoItems,
  normalizeItem,
  parsePurchaseData,
} from "./parser.js?v=20261231e";
import { sound } from "./sound.js?v=20261231e";
import { EffectsEngine } from "./effects.js?v=20261231e";
import {
  DEFAULT_QUOTE_TWEET_URL,
  buildRetweetIntentUrl,
  buildShareStats,
  buildTweetText,
  buildTwitterIntentUrl,
  countTwitterWeight,
  formatYen,
  judgeBonnouRank,
  normalizeTweetUrl,
  renderShareCard,
} from "./share.js?v=20261231h";

const STORAGE_KEY = "dlsite_bonnou_session_v1";
const MAX_INPUT_CHARS = 5 * 1024 * 1024;
const MAX_ITEMS = 5000;
const MAX_UNDO = 50;
const VALID_YEARS = new Set(["2026", "2025", "all"]);
const VALID_SCOPES = new Set(["purified", "all"]);
const VALID_AMOUNT_MODES = new Set(["exact", "rounded", "hidden"]);
const VALID_TITLE_MODES = new Set(["none", "top3"]);

const state = {
  items: [],
  undoStack: [],
  view: "import",
  listFilter: "pending",
  sort: "price-desc",
  yearFilter: "2026",
  soundEnabled: true,
  isBatchPurifying: false,
  share: {
    scope: "purified",
    amountMode: "exact",
    titleMode: "none",
    customNote: "",
    siteUrl: "",
    quoteTweetUrl: DEFAULT_QUOTE_TWEET_URL,
  },
  tweetManuallyEdited: false,
};

let effects = null;
let toastTimer = null;
let storageWarned = false;
const purifyTimers = new Map();
const inFlightPurifyIds = new Set();

let autoShareTimer = null;
let overlayHideTimer = null;
let overlayActiveCount = 0;
const MAX_FLYERS = 10;
const activeFlyers = new Set();
const prefersReducedMotion =
  window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches || false;

function cancelAutoShareTimer() {
  if (autoShareTimer) {
    clearTimeout(autoShareTimer);
    autoShareTimer = null;
  }
}

function scheduleAutoShareIfComplete() {
  cancelAutoShareTimer();
  const s = getStats();
  if (state.view !== "purify" || s.totalCount === 0 || s.pendingCount > 0) {
    return;
  }
  autoShareTimer = setTimeout(() => {
    autoShareTimer = null;
    const latest = getStats();
    if (state.view === "purify" && latest.totalCount > 0 && latest.pendingCount === 0) {
      switchView("share");
      showToast("すべての煩悩を払い終えました。結果証を共有できます。");
    }
  }, 900);
}

function hideBellOverlayImmediate() {
  if (overlayHideTimer) {
    clearTimeout(overlayHideTimer);
    overlayHideTimer = null;
  }
  overlayActiveCount = 0;
  const overlay = $("bell-stage-overlay");
  if (overlay) overlay.classList.remove("is-active");
}

function clearFlyers() {
  for (const el of activeFlyers) {
    el.remove();
  }
  activeFlyers.clear();
  hideBellOverlayImmediate();
}

function clearPendingPurifyTimers() {
  cancelAutoShareTimer();
  for (const timer of purifyTimers.values()) {
    clearTimeout(timer);
  }
  purifyTimers.clear();
  inFlightPurifyIds.clear();
  clearFlyers();
}

function retainBellOverlay() {
  if (overlayHideTimer) {
    clearTimeout(overlayHideTimer);
    overlayHideTimer = null;
  }
  overlayActiveCount += 1;
  const overlay = $("bell-stage-overlay");
  if (overlay) overlay.classList.add("is-active");
}

function releaseBellOverlay(delayMs = 280) {
  overlayActiveCount = Math.max(0, overlayActiveCount - 1);
  if (overlayActiveCount > 0) return;
  if (overlayHideTimer) clearTimeout(overlayHideTimer);
  overlayHideTimer = setTimeout(() => {
    overlayHideTimer = null;
    if (overlayActiveCount === 0) {
      const overlay = $("bell-stage-overlay");
      if (overlay) overlay.classList.remove("is-active");
    }
  }, delayMs);
}

function isBellVisibleInViewport() {
  const bell = $("btn-strike-bell");
  if (!bell) return false;
  const rect = bell.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0 && rect.top >= 48 && rect.bottom <= window.innerHeight - 24;
}

function getBellCenter(useOverlay) {
  if (useOverlay) {
    return { x: window.innerWidth / 2, y: window.innerHeight / 2 };
  }
  const bell = $("btn-strike-bell");
  const rect = bell ? bell.getBoundingClientRect() : null;
  if (rect && rect.width > 0 && rect.height > 0) {
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height * 0.48 };
  }
  return { x: window.innerWidth / 2, y: window.innerHeight * 0.45 };
}

function updateMobileFabVisibility() {
  const fab = $("mobile-fab-bell");
  if (!fab) return;
  const s = getStats();
  if (state.view !== "purify" || s.pendingCount === 0 || state.isBatchPurifying) {
    fab.classList.add("hidden");
    return;
  }
  const primaryBtn = $("btn-bell-primary");
  const rect = primaryBtn ? primaryBtn.getBoundingClientRect() : null;
  const scrolledPast = rect ? rect.bottom < 56 : false;
  fab.classList.toggle("hidden", !scrolledPast);
}

function $(id) {
  return document.getElementById(id);
}

function showToast(message) {
  const el = $("toast");
  if (!el) return;
  el.textContent = message;
  el.classList.add("is-visible");
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.classList.remove("is-visible");
  }, 2800);
}

function saveState() {
  try {
    const payload = {
      items: state.items,
      yearFilter: state.yearFilter,
      soundEnabled: state.soundEnabled,
      share: state.share,
    };
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch {
    if (!storageWarned) {
      storageWarned = true;
      showToast("タブの一時保存容量を超えたため、再読み込み時は保持されません。");
    }
  }
}

function loadState() {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const data = JSON.parse(raw);
    if (!data || typeof data !== "object") return;
    if (Array.isArray(data.items)) {
      state.items = data.items
        .slice(0, MAX_ITEMS)
        .map((it, idx) => normalizeItem(it, idx))
        .filter(Boolean);
    }
    if (typeof data.yearFilter === "string" && VALID_YEARS.has(data.yearFilter)) {
      state.yearFilter = data.yearFilter;
    }
    if (typeof data.soundEnabled === "boolean") {
      state.soundEnabled = data.soundEnabled;
    }
    if (data.share && typeof data.share === "object") {
      if (VALID_SCOPES.has(data.share.scope)) state.share.scope = data.share.scope;
      if (VALID_AMOUNT_MODES.has(data.share.amountMode)) state.share.amountMode = data.share.amountMode;
      if (VALID_TITLE_MODES.has(data.share.titleMode)) state.share.titleMode = data.share.titleMode;
      if (typeof data.share.customNote === "string") state.share.customNote = data.share.customNote.slice(0, 40);
      if (typeof data.share.siteUrl === "string") state.share.siteUrl = data.share.siteUrl.slice(0, 300);
      if (typeof data.share.quoteTweetUrl === "string" && data.share.quoteTweetUrl.trim()) {
        state.share.quoteTweetUrl = data.share.quoteTweetUrl.slice(0, 300);
      }
    }
  } catch {
    // 破損データは無視
  }
}

function getStats() {
  const totalCount = state.items.length;
  const totalAmount = state.items.reduce((s, it) => s + it.price, 0);
  const purifiedItems = state.items.filter((it) => it.purified);
  const pendingItems = state.items.filter((it) => !it.purified);
  const purifiedCount = purifiedItems.length;
  const pendingCount = pendingItems.length;
  const purifiedAmount = purifiedItems.reduce((s, it) => s + it.price, 0);
  const pendingAmount = pendingItems.reduce((s, it) => s + it.price, 0);
  const progress = totalCount > 0 ? Math.round((purifiedCount / totalCount) * 100) : 0;
  return {
    totalCount,
    totalAmount,
    purifiedCount,
    pendingCount,
    purifiedAmount,
    pendingAmount,
    progress,
  };
}

function getFilteredSortedItems() {
  let list = [...state.items];
  if (state.listFilter === "pending") {
    list = list.filter((it) => !it.purified);
  } else if (state.listFilter === "purified") {
    list = list.filter((it) => it.purified);
  }

  list.sort((a, b) => {
    switch (state.sort) {
      case "price-asc":
        return a.price - b.price;
      case "date-desc":
        return (b.date || "").localeCompare(a.date || "");
      case "date-asc":
        return (a.date || "").localeCompare(b.date || "");
      case "price-desc":
      default:
        return b.price - a.price;
    }
  });
  return list;
}

function switchView(viewName, updateHash = true) {
  cancelAutoShareTimer();
  const valid = ["import", "purify", "share"].includes(viewName) ? viewName : "import";
  state.view = valid;
  document.querySelectorAll(".view").forEach((el) => {
    el.classList.toggle("is-active", el.id === `view-${valid}`);
  });
  document.querySelectorAll(".step-btn").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.view === valid);
  });
  if (updateHash) {
    const nextHash = `#${valid}`;
    if (location.hash !== nextHash) {
      history.replaceState(null, "", nextHash);
    }
  }
  if (valid === "share") {
    updateShareView();
  }
  updateMobileFabVisibility();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function updateSummaryAndCounters() {
  const s = getStats();
  const badge = $("nav-remaining-badge");
  badge.textContent = String(s.pendingCount);
  badge.classList.toggle("hidden", s.pendingCount === 0);

  const importSummary = $("import-summary-card");
  const goFromHero = $("btn-go-purify-from-import");
  if (s.totalCount > 0) {
    importSummary.classList.remove("hidden");
    goFromHero.classList.remove("hidden");
    $("import-total-count").textContent = `${s.totalCount}件`;
    $("import-total-amount").textContent = formatYen(s.totalAmount);
    $("import-pending-text").textContent =
      s.pendingCount > 0 ? `未浄化 ${s.pendingCount}件` : "浄化完了";
  } else {
    importSummary.classList.add("hidden");
    goFromHero.classList.add("hidden");
  }

  $("stat-remaining-count").textContent = String(s.pendingCount);
  $("stat-remaining-amount").textContent = formatYen(s.pendingAmount);
  $("stat-purified-count").textContent = String(s.purifiedCount);
  $("stat-purified-amount").textContent = formatYen(s.purifiedAmount);

  $("pill-pending-count").textContent = String(s.pendingCount);
  $("pill-purified-count").textContent = String(s.purifiedCount);
  $("pill-all-count").textContent = String(s.totalCount);

  $("progress-percent").textContent = `${s.progress}%`;
  $("progress-fill").style.width = `${s.progress}%`;
  $("progress-bar").setAttribute("aria-valuenow", String(s.progress));

  const rank = judgeBonnouRank(s.totalCount, s.totalAmount);
  $("current-rank-name").textContent = s.totalCount === 0 ? "未奉納" : rank.title;

  $("btn-undo").disabled = state.undoStack.length === 0 || state.isBatchPurifying;
  $("btn-purify-all").disabled = s.pendingCount === 0 || state.isBatchPurifying;
  $("btn-strike-bell").disabled = state.isBatchPurifying;
  $("btn-bell-primary").disabled = s.pendingCount === 0 || state.isBatchPurifying;
  $("btn-reset-purify").disabled = s.purifiedCount === 0 || state.isBatchPurifying;

  const nirvana = $("nirvana-banner");
  if (s.totalCount > 0 && s.pendingCount === 0) {
    nirvana.classList.remove("hidden");
    $("nirvana-summary").textContent =
      `全${s.totalCount}件（${formatYen(s.totalAmount)}）の煩悩を払い終えました。`;
  } else {
    nirvana.classList.add("hidden");
  }
  updateMobileFabVisibility();
}

function createOfudaCard(item) {
  const card = document.createElement("button");
  card.type = "button";
  card.className = `ofuda-card${item.purified ? " is-purified" : ""}`;
  card.dataset.id = item.id;
  card.setAttribute(
    "aria-label",
    item.purified
      ? `${item.title} を未浄化へ戻す`
      : `${item.title}（${formatYen(item.price)}）を浄化する`
  );

  const meta = document.createElement("div");
  meta.className = "ofuda-meta";
  const dateSpan = document.createElement("span");
  const dateLabel = item.date ? item.date.replace(/-/g, "/") : "日付不明";
  dateSpan.textContent = item.time ? `${dateLabel} ${item.time}` : dateLabel;
  const codeSpan = document.createElement("span");
  codeSpan.className = "ofuda-code";
  codeSpan.textContent = item.genre || item.code || "煩悩札";
  meta.append(dateSpan, codeSpan);

  const titleEl = document.createElement("p");
  titleEl.className = "ofuda-title";
  titleEl.textContent = item.title;

  const circleEl = document.createElement("p");
  circleEl.className = "ofuda-circle";
  circleEl.textContent = item.circle || "";

  const footer = document.createElement("div");
  footer.className = "ofuda-footer";
  const priceEl = document.createElement("span");
  priceEl.className = "ofuda-price";
  priceEl.textContent = item.price > 0 ? formatYen(item.price) : "価格未設定";
  const actionEl = document.createElement("span");
  actionEl.className = "ofuda-action-hint";
  actionEl.textContent = item.purified ? "戻す" : "払う";
  footer.append(priceEl, actionEl);

  const stampEl = document.createElement("div");
  stampEl.className = "ofuda-stamp";
  stampEl.setAttribute("aria-hidden", "true");
  stampEl.textContent = item.stamp || "滅";

  if (item.circle) {
    card.append(meta, titleEl, circleEl, footer, stampEl);
  } else {
    card.append(meta, titleEl, footer, stampEl);
  }
  card.addEventListener("click", () => handleOfudaClick(item.id, card));
  return card;
}

function renderOfudaGrid() {
  const grid = $("ofuda-grid");
  const empty = $("empty-state");
  const emptyMsg = $("empty-state-message");
  const list = getFilteredSortedItems();

  grid.textContent = "";
  if (list.length === 0) {
    empty.classList.remove("hidden");
    if (state.items.length === 0) {
      emptyMsg.textContent = "まだ煩悩が納められていません。DLsite購入履歴を取り込むか、デモをお試しください。";
    } else if (state.listFilter === "pending") {
      emptyMsg.textContent = "未浄化の煩悩はありません。すべて払い終えました。";
    } else if (state.listFilter === "purified") {
      emptyMsg.textContent = "まだ浄化済みの煩悩はありません。鐘やお札をクリックして払いましょう。";
    } else {
      emptyMsg.textContent = "該当する煩悩がありません。";
    }
    return;
  }

  empty.classList.add("hidden");
  const frag = document.createDocumentFragment();
  for (const item of list) {
    frag.appendChild(createOfudaCard(item));
  }
  grid.appendChild(frag);
}

function refreshAll() {
  updateSummaryAndCounters();
  renderOfudaGrid();
  if (state.view === "share") {
    updateShareView();
  }
}

function animateBell(useOverlay = false, point = null) {
  const bell = useOverlay ? $("overlay-bell-svg") : $("btn-strike-bell");
  if (bell) {
    bell.classList.remove("is-ringing");
    void bell.offsetWidth;
    bell.classList.add("is-ringing");
  }
  effects?.spawnBellRingBurst(point || getBellCenter(useOverlay));
}

function createOfudaFlyer(item, startRect) {
  const layer = $("flyer-layer");
  if (!layer) return null;
  if (activeFlyers.size >= MAX_FLYERS) return null;

  const flyer = document.createElement("div");
  flyer.className = "ofuda-flyer";
  const w = Math.min(240, Math.max(150, startRect ? startRect.width : 196));
  const h = Math.min(200, Math.max(132, startRect ? startRect.height : 158));
  flyer.style.width = `${w}px`;
  flyer.style.height = `${h}px`;

  const meta = document.createElement("div");
  meta.className = "ofuda-meta";
  const dateSpan = document.createElement("span");
  const dateLabel = item.date ? item.date.replace(/-/g, "/") : "日付不明";
  dateSpan.textContent = item.time ? `${dateLabel} ${item.time}` : dateLabel;
  meta.appendChild(dateSpan);

  const titleEl = document.createElement("p");
  titleEl.className = "ofuda-title";
  titleEl.textContent = item.title;

  const footer = document.createElement("div");
  footer.className = "ofuda-footer";
  const priceEl = document.createElement("span");
  priceEl.className = "ofuda-price";
  priceEl.textContent = item.price > 0 ? formatYen(item.price) : "価格未設定";
  footer.appendChild(priceEl);

  const stampEl = document.createElement("div");
  stampEl.className = "ofuda-stamp";
  stampEl.textContent = item.stamp || "滅";

  flyer.append(meta, titleEl, footer, stampEl);
  layer.appendChild(flyer);
  activeFlyers.add(flyer);
  return { flyer, width: w, height: h };
}

function launchCardOntoBell(item, cardEl, options = {}) {
  const {
    forceOverlay = false,
    withBell = true,
    intensity = 1,
    flightMs = 480,
    holdMs = 650,
    burnMs = 950,
    fastBurn = false,
    onImpact,
  } = options;

  const useOverlay = forceOverlay || !isBellVisibleInViewport();
  if (prefersReducedMotion) {
    if (withBell) sound.playBell(intensity);
    sound.playBurn();
    onImpact?.();
    return Promise.resolve();
  }

  const startRect = cardEl ? cardEl.getBoundingClientRect() : null;
  if (cardEl) cardEl.classList.add("is-launched");

  if (useOverlay) retainBellOverlay();

  const target = getBellCenter(useOverlay);
  const flyerData = createOfudaFlyer(item, startRect);

  if (!flyerData || typeof flyerData.flyer.animate !== "function") {
    if (withBell) {
      sound.playBell(intensity);
      animateBell(useOverlay, target);
    }
    sound.playBurn();
    effects?.spawnBurnBurst(
      { left: target.x - 80, top: target.y - 70, width: 160, height: 140 },
      intensity
    );
    if (flyerData?.flyer) {
      activeFlyers.delete(flyerData.flyer);
      flyerData.flyer.remove();
    }
    onImpact?.();
    if (useOverlay) releaseBellOverlay(280);
    return Promise.resolve();
  }

  const { flyer, width, height } = flyerData;
  const startX = startRect
    ? startRect.left + startRect.width / 2 - width / 2
    : target.x - width / 2;
  const startY = startRect
    ? startRect.top + startRect.height / 2 - height / 2
    : Math.min(window.innerHeight - 100, target.y + 180) - height / 2;
  const endX = target.x - width / 2;
  const endY = target.y - height / 2;
  const tilt = (Math.random() - 0.5) * 14;

  flyer.style.transform = `translate3d(${startX}px, ${startY}px, 0) scale(1) rotate(0deg)`;

  return new Promise((resolve) => {
    const flightAnim = flyer.animate(
      [
        {
          transform: `translate3d(${startX}px, ${startY}px, 0) scale(1) rotate(0deg)`,
          opacity: 1,
        },
        {
          transform: `translate3d(${(startX + endX) / 2}px, ${Math.min(startY, endY) - 28}px, 0) scale(1.06) rotate(${tilt}deg)`,
          opacity: 1,
          offset: 0.55,
        },
        {
          transform: `translate3d(${endX}px, ${endY}px, 0) scale(1.05) rotate(${tilt * 0.15}deg)`,
          opacity: 1,
        },
      ],
      {
        duration: flightMs,
        easing: "cubic-bezier(0.22, 1, 0.36, 1)",
        fill: "forwards",
      }
    );

    flightAnim.onfinish = () => {
      // 1. 鐘に重なった瞬間に鐘が鳴り、文字を読むための静止時間を設ける
      const liveTarget = getBellCenter(useOverlay);
      if (withBell) {
        sound.playBell(intensity);
        animateBell(useOverlay, liveTarget);
      }

      const startBurn = () => {
        // 2. 読み溜めの後に朱印を押し、ゆっくり燃えて灰にする
        const burnTarget = getBellCenter(useOverlay);
        sound.playBurn();
        effects?.spawnBurnBurst(
          {
            left: burnTarget.x - width / 2,
            top: burnTarget.y - height / 2,
            width,
            height,
          },
          intensity
        );
        if (fastBurn) flyer.classList.add("is-fast");
        flyer.classList.add("is-burning");
        onImpact?.();

        const flyKey = `fly_${item.id}_${Math.random().toString(36).slice(2, 7)}`;
        const cleanupTimer = setTimeout(() => {
          purifyTimers.delete(flyKey);
          activeFlyers.delete(flyer);
          flyer.remove();
          if (useOverlay) releaseBellOverlay(320);
          resolve();
        }, burnMs);
        purifyTimers.set(flyKey, cleanupTimer);
      };

      if (holdMs > 0) {
        const holdKey = `hold_${item.id}_${Math.random().toString(36).slice(2, 7)}`;
        const holdTimer = setTimeout(() => {
          purifyTimers.delete(holdKey);
          startBurn();
        }, holdMs);
        purifyTimers.set(holdKey, holdTimer);
      } else {
        startBurn();
      }
    };
  });
}

function purifyItem(id, cardEl = null, options = {}) {
  const item = state.items.find((it) => it.id === id);
  if (!item || item.purified || inFlightPurifyIds.has(id)) return;

  const { withBell = true, intensity = 1 } = options;
  inFlightPurifyIds.add(id);

  launchCardOntoBell(item, cardEl, {
    forceOverlay: false,
    withBell,
    intensity,
    flightMs: 480,
    holdMs: 650,
    burnMs: 950,
    fastBurn: false,
    onImpact: () => {
      const finalize = () => {
        purifyTimers.delete(id);
        inFlightPurifyIds.delete(id);
        const live = state.items.find((it) => it.id === id);
        if (!live || live.purified) return;
        live.purified = true;
        live.purifiedAt = new Date().toISOString();
        state.undoStack.push(live.id);
        if (state.undoStack.length > MAX_UNDO) state.undoStack.shift();
        saveState();
        refreshAll();
        scheduleAutoShareIfComplete();
      };
      const t = setTimeout(finalize, 520);
      purifyTimers.set(id, t);
    },
  });
}

function restoreItem(id) {
  const item = state.items.find((it) => it.id === id);
  if (!item || !item.purified) return;
  item.purified = false;
  item.purifiedAt = "";
  state.undoStack = state.undoStack.filter((x) => x !== id);
  saveState();
  refreshAll();
  showToast("未練により煩悩を1件戻しました");
}

function handleOfudaClick(id, cardEl) {
  if (state.isBatchPurifying) return;
  const item = state.items.find((it) => it.id === id);
  if (!item) return;
  if (item.purified) {
    restoreItem(id);
  } else {
    purifyItem(id, cardEl, { withBell: true, intensity: 1 });
  }
}

function strikeBellOnce() {
  if (state.isBatchPurifying) return;
  const pending = state.items.filter((it) => !it.purified);
  if (pending.length === 0) {
    sound.playBell(0.9);
    animateBell();
    showToast("払うべき煩悩はありません。清浄な音色だけが響きました。");
    return;
  }

  // 現在の並び順で先頭の1件（燃焼中は除外）を払う
  const ordered = getFilteredSortedItems().filter((it) => !it.purified && !inFlightPurifyIds.has(it.id));
  const fallback = pending.filter((it) => !inFlightPurifyIds.has(it.id));
  const target = ordered[0] || fallback[0];
  if (!target) return;
  const cardEl = document.querySelector(`.ofuda-card[data-id="${CSS.escape(target.id)}"]`);
  purifyItem(target.id, cardEl, { withBell: true, intensity: 1.1 });
  showToast(`「${target.title.slice(0, 18)}${target.title.length > 18 ? "…" : ""}」を浄化中`);
}

async function purifyAllItems() {
  if (state.isBatchPurifying) return;
  clearPendingPurifyTimers();
  const pendingIds = getFilteredSortedItems()
    .filter((it) => !it.purified)
    .map((it) => it.id);
  const remainingAll = state.items.filter((it) => !it.purified).map((it) => it.id);
  const queue = pendingIds.length > 0 ? pendingIds : remainingAll;
  if (queue.length === 0) return;

  state.isBatchPurifying = true;
  updateSummaryAndCounters();

  const maxAnimated = Math.min(queue.length, 8);
  const stepMs = queue.length > 24 ? 240 : 340;
  const pendingPromises = [];

  for (let i = 0; i < queue.length; i++) {
    const id = queue[i];
    const item = state.items.find((it) => it.id === id);
    if (!item || item.purified) continue;

    const cardEl = document.querySelector(`.ofuda-card[data-id="${CSS.escape(id)}"]`);
    if (i < maxAnimated) {
      const p = launchCardOntoBell(item, cardEl, {
        forceOverlay: true,
        withBell: i === 0 || i === Math.floor(maxAnimated / 2) || i === maxAnimated - 1,
        intensity: i === maxAnimated - 1 ? 1.25 : 0.9,
        flightMs: 400,
        holdMs: 320,
        burnMs: 700,
        fastBurn: true,
      });
      pendingPromises.push(p);
      await new Promise((r) => setTimeout(r, stepMs));
    } else if (i === maxAnimated) {
      sound.playBell(1.1);
      effects?.spawnBellRingBurst(getBellCenter(true));
    }

    item.purified = true;
    item.purifiedAt = new Date().toISOString();
    state.undoStack.push(id);
    if (state.undoStack.length > MAX_UNDO) state.undoStack.shift();
  }

  await Promise.all(pendingPromises);
  state.isBatchPurifying = false;
  saveState();
  refreshAll();
  showToast(`一括大浄化完了: ${queue.length}件の煩悩を灰へ還しました`);
  scheduleAutoShareIfComplete();
}

function undoLast() {
  cancelAutoShareTimer();
  while (state.undoStack.length > 0) {
    const id = state.undoStack.pop();
    const item = state.items.find((it) => it.id === id && it.purified);
    if (item) {
      item.purified = false;
      item.purifiedAt = "";
      saveState();
      refreshAll();
      showToast("未練により直前の煩悩を1件戻しました");
      return;
    }
  }
  updateSummaryAndCounters();
}

function resetPurified() {
  clearPendingPurifyTimers();
  const purifiedCount = state.items.filter((it) => it.purified).length;
  if (purifiedCount === 0) return;
  for (const item of state.items) {
    item.purified = false;
    item.purifiedAt = "";
  }
  state.undoStack = [];
  saveState();
  refreshAll();
  showToast("全件を未浄化の状態へ戻しました");
}

function makeDedupKey(it) {
  return JSON.stringify([it.code, it.date, it.time, it.title, it.price]);
}

function applyImportedItems(rawItems, append, sourceLabel) {
  clearPendingPurifyTimers();
  const filtered = filterItemsByYear(rawItems, state.yearFilter);
  if (filtered.length === 0) {
    showToast(
      `対象年（${state.yearFilter === "all" ? "全期間" : `${state.yearFilter}年`}）に該当する作品がありませんでした（元データ: ${rawItems.length}件）`
    );
    return false;
  }

  let truncated = false;
  if (append) {
    const existingKeys = new Set(state.items.map(makeDedupKey));
    let added = 0;
    for (const it of filtered) {
      if (state.items.length >= MAX_ITEMS) {
        truncated = true;
        break;
      }
      const k = makeDedupKey(it);
      if (!existingKeys.has(k)) {
        state.items.push(it);
        existingKeys.add(k);
        added++;
      }
    }
    showToast(
      truncated
        ? `${sourceLabel}から ${added}件を追加しました（上限${MAX_ITEMS}件）`
        : `${sourceLabel}から ${added}件を追加しました`
    );
  } else {
    if (filtered.length > MAX_ITEMS) {
      truncated = true;
      state.items = filtered.slice(0, MAX_ITEMS);
    } else {
      state.items = filtered;
    }
    state.undoStack = [];
    showToast(
      truncated
        ? `${sourceLabel}から先頭${MAX_ITEMS}件を取り込みました`
        : `${sourceLabel}から ${state.items.length}件の煩悩を納めました`
    );
  }

  state.listFilter = "pending";
  document.querySelectorAll(".pill-btn").forEach((b) => {
    b.classList.toggle("is-active", b.dataset.filter === "pending");
  });
  state.tweetManuallyEdited = false;
  saveState();
  refreshAll();
  return true;
}

function loadDemo() {
  state.yearFilter = "2026";
  $("year-filter").value = "2026";
  applyImportedItems(getDemoItems(), false, "デモ煩悩");
  switchView("purify");
}

function syncShareInputsFromState() {
  $("share-scope").value = state.share.scope;
  $("share-amount-mode").value = state.share.amountMode;
  $("share-title-mode").value = state.share.titleMode;
  $("share-custom-note").value = state.share.customNote;
  $("share-site-url").value = state.share.siteUrl;
  $("share-quote-url").value = state.share.quoteTweetUrl;
}

function updateTweetControlsFromText(text) {
  const quoteUrl = normalizeTweetUrl(state.share.quoteTweetUrl);
  const weight = countTwitterWeight(text) + (quoteUrl ? 24 : 0);
  const countEl = $("tweet-char-count");
  countEl.textContent = `${weight} / 280`;
  const isOver = weight > 280;
  countEl.classList.toggle("is-over", isOver);
  const warnEl = $("tweet-limit-warning");
  if (warnEl) warnEl.classList.toggle("hidden", !isOver);

  $("btn-share-x").href = buildTwitterIntentUrl(text, quoteUrl);
  $("btn-share-x-label").textContent = quoteUrl ? "Xで引用ポスト" : "Xに投稿";

  const rtBtn = $("btn-retweet-origin");
  const rtUrl = buildRetweetIntentUrl(quoteUrl);
  if (rtBtn) {
    if (rtUrl) {
      rtBtn.href = rtUrl;
      rtBtn.classList.remove("hidden");
    } else {
      rtBtn.classList.add("hidden");
    }
  }
}

function updateShareView() {
  const stats = buildShareStats(state.items, state.share.scope, state.yearFilter);
  const canvas = $("share-canvas");
  renderShareCard(canvas, stats, state.share);

  if (!state.tweetManuallyEdited) {
    const text = buildTweetText(stats, state.share);
    $("tweet-text").value = text;
    updateTweetControlsFromText(text);
  } else {
    updateTweetControlsFromText($("tweet-text").value);
  }
}

async function copyText(text, successMsg) {
  try {
    await navigator.clipboard.writeText(text);
    showToast(successMsg);
  } catch {
    showToast("クリップボードへのコピーに失敗しました。手動で選択してコピーしてください。");
  }
}

function exportJsonBackup() {
  const blob = new Blob([JSON.stringify(state.items, null, 2)], {
    type: "application/json;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `bonnou-backup-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  showToast("JSONバックアップを保存しました");
}

function bindEvents() {
  // ナビゲーション
  document.querySelectorAll(".step-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchView(btn.dataset.view));
  });
  document.querySelectorAll("[data-goto]").forEach((btn) => {
    btn.addEventListener("click", () => switchView(btn.dataset.goto));
  });

  // 音声トグル
  const soundBtn = $("sound-toggle");
  const syncSoundUi = () => {
    sound.setEnabled(state.soundEnabled);
    soundBtn.setAttribute("aria-pressed", String(state.soundEnabled));
    $("sound-label").textContent = state.soundEnabled ? "音あり" : "音なし";
  };
  syncSoundUi();
  soundBtn.addEventListener("click", () => {
    state.soundEnabled = !state.soundEnabled;
    syncSoundUi();
    saveState();
    if (state.soundEnabled) sound.playBell(0.65);
  });

  // 取込タブ
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.dataset.tab;
      document.querySelectorAll(".tab-btn").forEach((b) => {
        const active = b.dataset.tab === target;
        b.classList.toggle("is-active", active);
        b.setAttribute("aria-selected", String(active));
      });
      document.querySelectorAll(".tab-panel").forEach((p) => {
        p.classList.toggle("is-active", p.dataset.panel === target);
      });
    });
  });

  // 対象年フィルタ
  $("year-filter").value = state.yearFilter;
  $("year-filter").addEventListener("change", (e) => {
    state.yearFilter = e.target.value;
    saveState();
    updateSummaryAndCounters();
  });

  // デモボタン
  $("btn-load-demo").addEventListener("click", loadDemo);
  $("btn-empty-demo").addEventListener("click", loadDemo);
  $("btn-go-purify-from-import").addEventListener("click", () => switchView("purify"));

  // テキスト / HTML 貼付解析
  $("btn-paste-clipboard").addEventListener("click", async () => {
    if (!navigator.clipboard || typeof navigator.clipboard.readText !== "function") {
      showToast("お使いのブラウザでは自動貼り付け非対応です。下の欄を長押しして貼り付けてください。");
      return;
    }
    try {
      const text = await navigator.clipboard.readText();
      if (!text) {
        showToast("クリップボードが空です。");
        return;
      }
      if (text.length > MAX_INPUT_CHARS) {
        showToast("クリップボードの内容が大きすぎます（5MB以下にしてください）");
        return;
      }
      $("paste-input").value = text;
      showToast("貼り付けました。「読み込む」を押してください。");
    } catch {
      showToast("読み取りが許可されませんでした。下の欄を長押しして貼り付けてください。");
    }
  });
  $("btn-clear-paste").addEventListener("click", () => {
    $("paste-input").value = "";
  });
  $("btn-parse-paste").addEventListener("click", () => {
    const raw = $("paste-input").value;
    if (raw.length > MAX_INPUT_CHARS) {
      showToast("入力サイズが大きすぎます（5MB以下にしてください）");
      return;
    }
    const res = parsePurchaseData(raw);
    if (res.error || res.items.length === 0) {
      showToast(res.error || "取り込めるデータが見つかりませんでした");
      return;
    }
    const ok = applyImportedItems(res.items, $("append-mode").checked, res.format);
    if (ok) switchView("purify");
  });

  // ファイル読込 / ドロップ
  const handleFile = (file) => {
    if (!file) return;
    if (file.size > 15 * 1024 * 1024) {
      showToast("ファイルサイズが大きすぎます（15MB以下を推奨）");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const res = parsePurchaseData(String(reader.result || ""));
      if (res.error || res.items.length === 0) {
        showToast(res.error || "ファイルから作品データを認識できませんでした");
        return;
      }
      const ok = applyImportedItems(res.items, $("append-mode").checked, file.name);
      if (ok) switchView("purify");
    };
    reader.onerror = () => showToast("ファイルの読み込みに失敗しました");
    reader.readAsText(file, "utf-8");
  };

  $("file-input").addEventListener("change", (e) => {
    handleFile(e.target.files?.[0]);
    e.target.value = "";
  });

  const dropzone = $("file-dropzone");
  dropzone.addEventListener("dragover", (e) => {
    e.preventDefault();
    dropzone.classList.add("is-dragover");
  });
  dropzone.addEventListener("dragleave", () => {
    dropzone.classList.remove("is-dragover");
  });
  dropzone.addEventListener("drop", (e) => {
    e.preventDefault();
    dropzone.classList.remove("is-dragover");
    handleFile(e.dataTransfer?.files?.[0]);
  });

  // 手動追加フォーム
  $("manual-date").value = "2026-12-27";
  $("manual-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const title = $("manual-title").value.trim();
    const price = Number($("manual-price").value);
    const date = $("manual-date").value;
    if (!title) return;
    const item = normalizeItem({ title, price, date }, state.items.length);
    if (!item) return;
    state.items.unshift(item);
    state.tweetManuallyEdited = false;
    $("manual-title").value = "";
    $("manual-price").value = "";
    saveState();
    refreshAll();
    showToast("煩悩を1件追加しました");
  });

  // データ管理
  $("btn-export-json").addEventListener("click", exportJsonBackup);
  $("btn-clear-all-data").addEventListener("click", () => {
    if (state.items.length === 0) return;
    if (!confirm("このタブに保存された煩悩リストをすべて消去しますか？（DLsite本体のデータには影響しません）")) {
      return;
    }
    clearPendingPurifyTimers();
    state.items = [];
    state.undoStack = [];
    state.tweetManuallyEdited = false;
    saveState();
    refreshAll();
    showToast("保存データを消去しました");
  });

  // 浄化操作
  $("btn-strike-bell").addEventListener("click", strikeBellOnce);
  $("btn-bell-primary").addEventListener("click", strikeBellOnce);
  $("mobile-fab-bell").addEventListener("click", strikeBellOnce);
  $("btn-purify-all").addEventListener("click", purifyAllItems);
  $("btn-undo").addEventListener("click", undoLast);
  $("btn-reset-purify").addEventListener("click", resetPurified);

  window.addEventListener("scroll", updateMobileFabVisibility, { passive: true });
  window.addEventListener("resize", updateMobileFabVisibility, { passive: true });

  // フィルタ & ソート
  document.querySelectorAll(".pill-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.listFilter = btn.dataset.filter;
      document.querySelectorAll(".pill-btn").forEach((b) => {
        b.classList.toggle("is-active", b === btn);
      });
      renderOfudaGrid();
    });
  });
  $("sort-select").addEventListener("change", (e) => {
    state.sort = e.target.value;
    renderOfudaGrid();
  });

  // 共有設定
  syncShareInputsFromState();
  const onShareConfigChange = () => {
    state.share.scope = $("share-scope").value;
    state.share.amountMode = $("share-amount-mode").value;
    state.share.titleMode = $("share-title-mode").value;
    state.share.customNote = $("share-custom-note").value;
    state.share.siteUrl = $("share-site-url").value;
    state.share.quoteTweetUrl = $("share-quote-url").value;
    state.tweetManuallyEdited = false;
    saveState();
    updateShareView();
  };
  [
    "share-scope",
    "share-amount-mode",
    "share-title-mode",
    "share-custom-note",
    "share-site-url",
    "share-quote-url",
  ].forEach((id) => {
    $(id).addEventListener("input", onShareConfigChange);
    $(id).addEventListener("change", onShareConfigChange);
  });

  $("tweet-text").addEventListener("input", (e) => {
    state.tweetManuallyEdited = true;
    updateTweetControlsFromText(e.target.value);
  });

  $("btn-copy-tweet").addEventListener("click", () => {
    copyText($("tweet-text").value, "投稿文をコピーしました");
  });

  $("btn-share-with-image").addEventListener("click", () => {
    const canvas = $("share-canvas");
    if (!navigator.share) {
      showToast("お使いの環境は画像直接共有に非対応です。「画像を保存」または「画像をコピー」をご利用ください。");
      return;
    }
    canvas.toBlob(async (blob) => {
      if (!blob) return;
      const file = new File([blob], "bonnou-result.png", { type: "image/png" });
      const quoteUrl = normalizeTweetUrl(state.share.quoteTweetUrl);
      const rawText = $("tweet-text").value;
      const shareData = {
        files: [file],
        text: quoteUrl ? `${rawText}\n${quoteUrl}` : rawText,
      };
      if (navigator.canShare && !navigator.canShare({ files: [file] })) {
        showToast("このブラウザでは画像ファイルの直接共有に非対応です。「画像を保存」をご利用ください。");
        return;
      }
      try {
        await navigator.share(shareData);
      } catch (err) {
        if (err?.name !== "AbortError") {
          showToast("共有に失敗しました。「画像を保存」または「画像をコピー」をご利用ください。");
        }
      }
    }, "image/png");
  });

  $("btn-download-card").addEventListener("click", () => {
    const canvas = $("share-canvas");
    const link = document.createElement("a");
    link.download = `bonnou-result-${new Date().toISOString().slice(0, 10)}.png`;
    link.href = canvas.toDataURL("image/png");
    document.body.appendChild(link);
    link.click();
    link.remove();
    showToast("結果証画像を保存しました");
  });

  $("btn-copy-card").addEventListener("click", () => {
    const canvas = $("share-canvas");
    if (!navigator.clipboard || typeof ClipboardItem === "undefined") {
      showToast("お使いのブラウザでは画像コピーに非対応です。「保存（PNG）」をご利用ください。");
      return;
    }
    canvas.toBlob(async (blob) => {
      if (!blob) return;
      try {
        await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
        showToast("結果証画像をクリップボードへコピーしました");
      } catch {
        showToast("画像コピーに失敗しました。「保存（PNG）」をご利用ください。");
      }
    }, "image/png");
  });
}

function init() {
  loadState();
  effects = new EffectsEngine($("fx-canvas"));
  bindEvents();
  refreshAll();
  const initialHash = location.hash.replace(/^#/, "");
  if (["import", "purify", "share"].includes(initialHash)) {
    switchView(initialHash, false);
  }
  updateShareView();
}

init();
