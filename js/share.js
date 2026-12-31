// X（Twitter）共有テキスト生成・文字数判定・御朱印風結果証PNG描画モジュール

export function formatYen(amount) {
  return `${Math.round(Number(amount) || 0).toLocaleString("ja-JP")}円`;
}

export function formatRoundedYen(amount) {
  const n = Math.max(0, Math.round(Number(amount) || 0));
  if (n === 0) return "0円";
  if (n < 1000) return "千円未満";
  if (n < 9500) return `約${Math.round(n / 1000)}千円`;
  if (n < 10500) return "約1万円";
  const man = n / 10000;
  return man >= 10 ? `約${Math.round(man)}万円` : `約${(Math.round(man * 10) / 10).toFixed(1).replace(/\.0$/, "")}万円`;
}

export function judgeBonnouRank(count, amount) {
  if (count === 0) return { title: "無垢の境地", desc: "まだ煩悩が奉納されていません" };
  if (amount >= 100000 || count >= 108) {
    return { title: "百八超えの覇者", desc: "除夜の鐘が鳴り止まぬ大業を浄化" };
  }
  if (amount >= 50000 || count >= 40) {
    return { title: "業深き大檀家", desc: "創作者たちを力強く支えた証" };
  }
  if (amount >= 20000 || count >= 15) {
    return { title: "煩悩の探求者", desc: "数多の誘惑に素直であった一年" };
  }
  if (amount >= 5000 || count >= 5) {
    return { title: "軽微な迷い人", desc: "ほどよく煩悩と付き合った一年" };
  }
  return { title: "ほぼ悟りの境地", desc: "極めて清らかな購買記録" };
}

// 宣伝ポスト（引用 / RT 対象のデフォルトURL）
export const DEFAULT_QUOTE_TWEET_URL = "https://x.com/mi_tomo_11_8/status/2138563010356826446";

export function isSafeHttpUrl(url) {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

export function extractTweetId(raw) {
  const s = String(raw ?? "").trim();
  if (!s) return "";
  if (/^\d{10,22}$/.test(s)) return s;
  try {
    const u = new URL(s);
    const host = u.hostname.toLowerCase();
    if (host !== "x.com" && host !== "www.x.com" && host !== "twitter.com" && host !== "www.twitter.com" && host !== "mobile.twitter.com") {
      return "";
    }
    const m = u.pathname.match(/\/status\/(\d{10,22})/);
    return m ? m[1] : "";
  } catch {
    return "";
  }
}

export function normalizeTweetUrl(raw) {
  const id = extractTweetId(raw);
  if (!id) return "";
  const s = String(raw ?? "").trim();
  try {
    const u = new URL(s);
    const host = u.hostname.toLowerCase();
    if (host === "x.com" || host === "www.x.com" || host === "twitter.com" || host === "www.twitter.com" || host === "mobile.twitter.com") {
      const m = u.pathname.match(/^\/([A-Za-z0-9_]{1,15})\/status\/(\d{10,22})/);
      if (m) return `https://x.com/${m[1]}/status/${m[2]}`;
    }
  } catch {
    // 数字IDのみの場合は i/status/<id> 形式へ正規化
  }
  return `https://x.com/i/status/${id}`;
}

// X の簡易加重文字数カウント（ASCII=1, それ以外=2, URL=23）
export function countTwitterWeight(text) {
  const urlRegex = /https?:\/\/\S+/g;
  let weight = 0;
  const withoutUrls = text.replace(urlRegex, () => {
    weight += 23;
    return "";
  });
  for (const ch of withoutUrls) {
    const cp = ch.codePointAt(0);
    weight += cp <= 0x007f ? 1 : 2;
  }
  return weight;
}

export function buildShareStats(items, scope, yearFilter) {
  const target = scope === "all" ? items : items.filter((it) => it.purified);
  const count = target.length;
  const amount = target.reduce((sum, it) => sum + (Number(it.price) || 0), 0);
  const maxItem = target.reduce(
    (best, it) => (!best || it.price > best.price ? it : best),
    null
  );
  const top3 = [...target]
    .sort((a, b) => b.price - a.price)
    .slice(0, 3);
  const allCount = items.length;
  const allPurified = items.filter((it) => it.purified).length;
  const rank = judgeBonnouRank(count, amount);
  const yearLabel = yearFilter && yearFilter !== "all" ? `${yearFilter}年` : "累計";

  return {
    target,
    count,
    amount,
    maxItem,
    top3,
    allCount,
    allPurified,
    rank,
    yearLabel,
  };
}

function charWeight(ch) {
  const cp = ch.codePointAt(0);
  return cp <= 0x007f ? 1 : 2;
}

function truncateByWeight(str, maxWeight) {
  if (maxWeight <= 0) return "";
  let total = 0;
  for (const ch of str) total += charWeight(ch);
  if (total <= maxWeight) return str;
  const budget = Math.max(0, maxWeight - 2); // "…" 分
  let out = "";
  let used = 0;
  for (const ch of str) {
    const w = charWeight(ch);
    if (used + w > budget) break;
    out += ch;
    used += w;
  }
  return out ? `${out}…` : "";
}

export function buildTweetText(stats, options) {
  const { amountMode, titleMode, customNote, siteUrl, quoteTweetUrl } = options;
  // 引用URLをintentの url= パラメータで付ける場合、そのURL分（23ウェイト+改行1）を差し引く
  const hasQuoteUrl = Boolean(normalizeTweetUrl(quoteTweetUrl));
  const LIMIT = hasQuoteUrl ? 280 - 24 : 280;

  const headerLines = [];
  headerLines.push(`【DL煩悩除夜の鐘 ${stats.yearLabel}結果証】`);
  const actionWord = options.scope === "all" ? "奉納した煩悩" : "浄化した煩悩";
  headerLines.push(`${actionWord}: ${stats.count}件`);

  const maxLine =
    amountMode === "exact" && stats.maxItem && stats.maxItem.price > 0
      ? `最大業（最高単価）: ${formatYen(stats.maxItem.price)}`
      : "";

  if (amountMode === "exact") {
    headerLines.push(`総額: ${formatYen(stats.amount)}`);
  } else if (amountMode === "rounded") {
    headerLines.push(`総額: ${formatRoundedYen(stats.amount)}`);
  }

  const rankLine = `称号: ${stats.rank.title}`;

  const footerLines = ["#DL煩悩除夜の鐘"];
  if (siteUrl && isSafeHttpUrl(siteUrl.trim())) {
    footerLines.push(siteUrl.trim());
  }

  const noteLines = [];
  if (customNote && customNote.trim()) {
    noteLines.push("");
    noteLines.push(`ひとこと: ${customNote.trim()}`);
  }

  const assemble = (includeMax, topLines) => {
    const parts = [...headerLines];
    if (includeMax && maxLine) parts.push(maxLine);
    parts.push(rankLine);
    if (topLines.length > 0) {
      parts.push("");
      parts.push("主な煩悩:");
      parts.push(...topLines);
    }
    parts.push(...noteLines);
    parts.push("");
    parts.push(...footerLines);
    return parts.join("\n");
  };

  // top3 を指定していない場合は通常組み立て（万一280超過時はひとことを切り詰める）
  if (titleMode !== "top3" || stats.top3.length === 0) {
    let text = assemble(true, []);
    if (countTwitterWeight(text) <= LIMIT) return text;
    text = assemble(false, []);
    if (countTwitterWeight(text) <= LIMIT) return text;
    if (noteLines.length > 0) {
      const baseWithoutNote = assemble(false, []).replace(noteLines.join("\n"), "");
      const notePrefix = "\nひとこと: ";
      const budget = LIMIT - countTwitterWeight(baseWithoutNote) - countTwitterWeight(notePrefix);
      const trimmedNote = truncateByWeight(customNote.trim(), budget);
      noteLines.length = 0;
      if (trimmedNote) noteLines.push("", `ひとこと: ${trimmedNote}`);
      return assemble(false, []);
    }
    return text;
  }

  // top3 表示時は、280ウェイト内に自動で収まるよう件数・タイトル長を調整
  // 最高額作品がtop3の先頭に出るため、maxLine は省いてタイトル領域を確保する
  const tryTopCounts = [Math.min(3, stats.top3.length), 2, 1].filter(
    (c, idx, arr) => c >= 1 && c <= stats.top3.length && arr.indexOf(c) === idx
  );

  for (const includeMax of [false]) {
    for (const count of tryTopCounts) {
      const slice = stats.top3.slice(0, count);
      const suffixList = slice.map((item) =>
        amountMode === "exact"
          ? `（${formatYen(item.price)}）`
          : amountMode === "rounded"
            ? `（${formatRoundedYen(item.price)}）`
            : ""
      );
      const skeleton = slice.map((_, idx) => `・${suffixList[idx]}`);
      const skeletonText = assemble(includeMax, skeleton);
      const remaining = LIMIT - countTwitterWeight(skeletonText);
      const perTitleMax = Math.floor(remaining / count);

      if (perTitleMax >= 10) {
        const cap = Math.min(28, perTitleMax);
        const topLines = slice.map(
          (item, idx) => `・${truncateByWeight(item.title, cap)}${suffixList[idx]}`
        );
        const candidate = assemble(includeMax, topLines);
        if (countTwitterWeight(candidate) <= LIMIT) {
          return candidate;
        }
      }
    }
  }

  // 極端にひとことが長い等で1件も入らない場合はタイトル省略で確実に280以内に収める
  return assemble(true, []);
}

export function buildTwitterIntentUrl(text, quoteTweetUrl = "") {
  const base = "https://x.com/intent/tweet";
  const params = new URLSearchParams({ text });
  const normalizedQuote = normalizeTweetUrl(quoteTweetUrl);
  if (normalizedQuote) {
    params.set("url", normalizedQuote);
  }
  return `${base}?${params.toString()}`;
}

export function buildRetweetIntentUrl(quoteTweetUrl = "") {
  const id = extractTweetId(quoteTweetUrl);
  if (!id) return "";
  return `https://x.com/intent/retweet?tweet_id=${encodeURIComponent(id)}`;
}

// 1200x630 の結果証カードを Canvas に描画（ゴシック・ダーク色味）
export function renderShareCard(canvas, stats, options) {
  const ctx = canvas.getContext("2d");
  const W = 1200;
  const H = 630;
  canvas.width = W;
  canvas.height = H;

  const font = '"Noto Sans JP", "Hiragino Kaku Gothic ProN", "Yu Gothic UI", sans-serif';

  // 背景（ソリッド漆黒）
  ctx.fillStyle = "#120e0b";
  ctx.fillRect(0, 0, W, H);

  // 細い実線枠
  ctx.strokeStyle = "rgba(240, 232, 216, 0.24)";
  ctx.lineWidth = 2;
  ctx.strokeRect(36, 36, W - 72, H - 72);

  // ヘッダー
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = "#a69986";
  ctx.font = `500 22px ${font}`;
  ctx.fillText(`${stats.yearLabel} 集計（非公式）`, 84, 102);

  ctx.fillStyle = "#f0e8d8";
  ctx.font = `900 50px ${font}`;
  ctx.fillText("DL煩悩除夜の鐘", 84, 162, W - 280);

  // 右上のシンプルな朱の丸印
  const sealChar = stats.allCount > 0 && stats.allPurified >= stats.allCount ? "満" : "浄";
  ctx.save();
  ctx.translate(W - 134, 128);
  ctx.rotate(-0.1);
  ctx.strokeStyle = "#c4392b";
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(0, 0, 44, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = "#c4392b";
  ctx.font = `900 46px ${font}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(sealChar, 0, 2);
  ctx.restore();

  // 区切り線
  ctx.strokeStyle = "rgba(240, 232, 216, 0.14)";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(84, 210);
  ctx.lineTo(W - 84, 210);
  ctx.stroke();

  // 左カラム: 件数
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = "#a69986";
  ctx.font = `500 22px ${font}`;
  ctx.fillText(options.scope === "all" ? "対象件数" : "浄化件数", 84, 272);

  ctx.fillStyle = "#f0e8d8";
  ctx.font = `900 108px ${font}`;
  const countStr = String(stats.count);
  ctx.fillText(countStr, 84, 386);
  const countW = ctx.measureText(countStr).width;
  ctx.fillStyle = "#a69986";
  ctx.font = `700 32px ${font}`;
  ctx.fillText("件", 84 + countW + 10, 380);

  // 右カラム: 金額
  const col2X = 480;
  ctx.fillStyle = "#a69986";
  ctx.font = `500 22px ${font}`;
  ctx.fillText("総額", col2X, 272);

  const amountDisplay =
    options.amountMode === "exact"
      ? formatYen(stats.amount)
      : options.amountMode === "rounded"
        ? formatRoundedYen(stats.amount)
        : "非表示";

  ctx.fillStyle = options.amountMode === "hidden" ? "#7a6f60" : "#c8a45c";
  ctx.font = `900 84px ${font}`;
  ctx.fillText(amountDisplay, col2X, 378, W - col2X - 84);

  // 下段区切り線
  ctx.strokeStyle = "rgba(240, 232, 216, 0.14)";
  ctx.beginPath();
  ctx.moveTo(84, 438);
  ctx.lineTo(W - 84, 438);
  ctx.stroke();

  // 称号
  ctx.fillStyle = "#a69986";
  ctx.font = `500 18px ${font}`;
  ctx.fillText("称号", 84, 482);

  ctx.fillStyle = "#f0e8d8";
  ctx.font = `900 38px ${font}`;
  ctx.fillText(stats.rank.title, 84, 530, W - 360);

  if (options.customNote && options.customNote.trim()) {
    ctx.fillStyle = "#a69986";
    ctx.font = `400 20px ${font}`;
    ctx.fillText(options.customNote.trim(), 84, 566, W - 360);
  }

  // 右下ハッシュタグ
  ctx.textAlign = "right";
  ctx.fillStyle = "#a69986";
  ctx.font = `700 20px ${font}`;
  ctx.fillText("#DL煩悩除夜の鐘", W - 84, 558);
}
