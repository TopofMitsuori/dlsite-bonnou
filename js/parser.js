// DLsite購入履歴のクライアントサイド解析モジュール
// セキュリティ方針: ユーザー入力HTMLは DOMParser でのみ解析し、実DOMには一切挿入しない。

export const STAMPS = ["滅", "浄", "払", "消", "悟", "空"];

function makeId(seedText = "") {
  const rand = Math.random().toString(36).slice(2, 8);
  const hash = Math.abs(
    Array.from(seedText).reduce((acc, ch) => (acc * 31 + ch.charCodeAt(0)) | 0, 0)
  ).toString(36);
  return `bn_${Date.now().toString(36)}_${hash}_${rand}`;
}

const MAX_PRICE = 100000000;
const EDGE_TRIM_CHARS = new Set([" ", "\t", "\r", "\n", "\u3000", "|", "｜", "/", "・", "-"]);

function trimEdgeSymbols(str) {
  let start = 0;
  let end = str.length;
  while (start < end && EDGE_TRIM_CHARS.has(str[start])) start++;
  while (end > start && EDGE_TRIM_CHARS.has(str[end - 1])) end--;
  return str.slice(start, end);
}

// O(n) の「作品名 [サークル名]」分離（正規表現バックトラッキング回避）
function splitTitleAndCircle(str) {
  const trimmed = str.trim();
  if (!trimmed.endsWith("]")) return null;
  const openIdx = trimmed.lastIndexOf("[");
  if (openIdx <= 0) return null;
  const inner = trimmed.slice(openIdx + 1, -1).trim();
  if (!inner || inner.includes("[") || inner.includes("]")) return null;
  const titlePart = trimmed.slice(0, openIdx).trim();
  if (!titlePart) return null;
  return { title: titlePart, circle: inner };
}

export function normalizePrice(raw) {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return Math.min(MAX_PRICE, Math.max(0, Math.round(raw)));
  }
  const str = String(raw ?? "")
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[,，、\s]/g, "")
    .replace(/−/g, "-");
  if (/^[-¥\\]*-/.test(str)) return 0;
  const m = str.match(/(\d+)/);
  if (!m) return 0;
  const val = parseInt(m[1], 10);
  return Number.isFinite(val) ? Math.min(MAX_PRICE, Math.max(0, val)) : 0;
}

export function normalizeDate(raw) {
  const s = String(raw ?? "")
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .trim();
  if (!s) return "";
  const m = s.match(/(\d{4})[\/年.\-\s](\d{1,2})[\/月.\-\s](\d{1,2})/);
  if (!m) return "";
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (y < 1990 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) return "";
  return `${m[1]}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

export function sanitizeTitle(raw) {
  return String(raw ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);
}

export function extractWorkCode(raw) {
  const m = String(raw ?? "").toUpperCase().match(/\b([RBV]J\d{6,9})\b/);
  return m ? m[1] : "";
}

export function normalizeItem(input, fallbackIndex = 0) {
  if (!input || typeof input !== "object") return null;
  const title = sanitizeTitle(
    input.title ?? input.work_name ?? input.workName ?? input.name ?? ""
  );
  if (!title) return null;

  const price = normalizePrice(
    input.price ?? input.work_price ?? input.workPrice ?? input.amount ?? 0
  );
  const date = normalizeDate(
    input.date ?? input.buyDate ?? input.buy_date ?? input.purchaseDate ?? ""
  );
  const code = extractWorkCode(
    input.code ?? input.id ?? input.workId ?? input.url ?? input.link ?? title
  );
  const circle = sanitizeTitle(input.circle ?? input.maker ?? "");
  const genre = sanitizeTitle(input.genre ?? input.category ?? "");
  const rawTime = typeof input.time === "string" ? input.time.trim() : "";
  const time = /^\d{1,2}:\d{2}$/.test(rawTime) ? rawTime.padStart(5, "0") : "";
  const stamp =
    typeof input.stamp === "string" && STAMPS.includes(input.stamp)
      ? input.stamp
      : STAMPS[fallbackIndex % STAMPS.length];
  const rawPurifiedAt = typeof input.purifiedAt === "string" ? input.purifiedAt.trim() : "";
  const purifiedAt =
    rawPurifiedAt.length <= 40 && /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(rawPurifiedAt)
      ? rawPurifiedAt
      : "";

  return {
    id: makeId(`${code}_${date}_${time}_${title}_${fallbackIndex}`),
    title,
    price,
    date,
    time,
    code,
    circle,
    genre,
    purified: Boolean(input.purified),
    purifiedAt,
    stamp,
  };
}

function parseJson(rawText) {
  const parsed = JSON.parse(rawText);
  const list = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.items)
      ? parsed.items
      : Array.isArray(parsed?.works)
        ? parsed.works
        : Array.isArray(parsed?.data)
          ? parsed.data
          : null;
  if (!list) return [];
  return list.map((entry, idx) => normalizeItem(entry, idx)).filter(Boolean);
}

function parseHtml(rawHtml) {
  // DOMParser はスクリプトを実行せず安全に構造解析できる
  const parser = new DOMParser();
  const doc = parser.parseFromString(rawHtml, "text/html");
  const items = [];
  const seen = new Set();

  // パターン1: 購入履歴テーブルの行
  const rows = doc.querySelectorAll(
    "table.work_list tr, table.buy_history tr, .work_list_item, .userbuy_item, .work_summary, tr"
  );
  for (const row of rows) {
    const link = row.querySelector(
      'a.work_link, .work_name a, a[href*="/product_id/"], a[href*="/from_id/"], a[href*="RJ"], a[href*="BJ"], a[href*="VJ"]'
    );
    const titleEl = link || row.querySelector(".work_name, .title");
    if (!titleEl) continue;

    const title = sanitizeTitle(titleEl.textContent);
    if (!title || title.length < 2) continue;

    const href = link?.getAttribute("href") || "";
    const rowText = row.textContent || "";
    const dateEl = row.querySelector(".work_date, .buy_date, .date");
    const priceEl = row.querySelector(".work_price, .price, .buy_price");

    const date =
      normalizeDate(dateEl?.textContent || "") ||
      normalizeDate(rowText);

    let price = normalizePrice(priceEl?.textContent || "");
    if (price === 0) {
      const priceMatch = rowText.match(/([\d,]{2,})\s*円/);
      if (priceMatch) price = normalizePrice(priceMatch[1]);
    }

    const code = extractWorkCode(`${href} ${rowText}`);
    const key = `${code}|${date}|${title}`;
    if (seen.has(key)) continue;
    seen.add(key);

    items.push(normalizeItem({ title, price, date, code }, items.length));
  }

  return items.filter(Boolean);
}

function splitDelimitedLine(line, delimiter) {
  const result = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      result.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  result.push(cur.trim());
  return result;
}

function parsePlainOrCsv(rawText) {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length === 0) return [];

  const items = [];
  const headerLike = /^(date|buy_?date|purchase|日付|購入日|title|work_?name|作品名|タイトル)/i;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (i === 0 && headerLike.test(line)) {
      continue;
    }
    if (DLSITE_NOISE_LINES.has(line) || /^\d+\s*件中\s*\d+/.test(line)) {
      continue;
    }

    // TSV または CSV 形式を優先判定
    const hasTab = line.includes("\t");
    const hasComma = line.includes(",");
    if (hasTab || hasComma) {
      const cols = splitDelimitedLine(line, hasTab ? "\t" : ",");
      if (cols.length >= 2) {
        let date = "";
        let price = 0;
        let code = "";
        const titleCandidates = [];

        for (const col of cols) {
          const maybeDate = normalizeDate(col);
          if (!date && maybeDate) {
            date = maybeDate;
            continue;
          }
          const maybeCode = extractWorkCode(col);
          if (!code && maybeCode && col.length <= 16) {
            code = maybeCode;
            continue;
          }
          const cleanedNum = col.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/[,，、\s円¥\\]/g, "");
          if (/^\d+$/.test(cleanedNum) && cleanedNum.length <= 7 && (col.includes("円") || col.includes("¥") || Number(cleanedNum) > 0)) {
            price = normalizePrice(cleanedNum);
            continue;
          }
          if (col.length >= 2 && !/^[\d\s\-/]+$/.test(col)) {
            titleCandidates.push(col);
          }
        }

        const title = titleCandidates.sort((a, b) => b.length - a.length)[0] || "";
        if (title) {
          items.push(normalizeItem({ title, price, date, code }, items.length));
          continue;
        }
      }
    }

    // 自由テキスト行から「日付・金額・作品名」を抽出
    let remainder = line;
    const dateMatch = remainder.match(/(\d{4}[\/年.\-]\d{1,2}[\/月.\-]\d{1,2}日?)/);
    const date = dateMatch ? normalizeDate(dateMatch[1]) : "";
    if (dateMatch) remainder = remainder.replace(dateMatch[1], " ");

    const code = extractWorkCode(remainder);
    const priceMatch = remainder.match(/([¥\\]?\s*[\d,]{2,}\s*円|[¥\\]\s*[\d,]{2,})/);
    const price = priceMatch ? normalizePrice(priceMatch[1]) : 0;
    if (priceMatch) remainder = remainder.replace(priceMatch[1], " ");

    const title = sanitizeTitle(trimEdgeSymbols(remainder));
    if (title.length >= 2) {
      items.push(normalizeItem({ title, price, date, code }, items.length));
    }
  }

  return items.filter(Boolean);
}

const DLSITE_RATING_LABELS = new Set(["全年齢", "R-15", "R15", "R-18", "R18", "18禁", "成年"]);

function parseDlsiteCopiedPage(rawText) {
  // 「購入日時 ... 作品 ... 価格（税込）」ヘッダーを含む全選択コピペ形式を解析
  const headerRe = /購入日時[\t ]+作品[\s\S]{0,80}?価格（?税込）?/;
  const headerMatch = rawText.match(headerRe);
  if (!headerMatch) return null;

  let body = rawText.slice(headerMatch.index + headerMatch[0].length);
  // 末尾の「マイページメニュー」やフッター以降を切り捨てて誤検出を防ぐ
  const stopRe = /^(マイページメニュー|このページの上部へ|総合トップ\s+同人|DLsiteについて|推奨環境：)/m;
  const stopMatch = body.match(stopRe);
  if (stopMatch) {
    body = body.slice(0, stopMatch.index);
  }

  // 各購入レコードの開始行: 「2026/12/25 16:32」等（時刻あり・なし両対応、改行越え防止）
  const recordStartRe = /^(\d{4}[\/年.\-]\d{1,2}[\/月.\-]\d{1,2})(?:[ \t]+(\d{1,2}:\d{2}))?(?:\t|[ \t]*$)/gm;
  const matches = [];
  let m;
  while ((m = recordStartRe.exec(body)) !== null) {
    matches.push({
      index: m.index,
      headerEnd: m.index + m[0].length,
      date: normalizeDate(m[1]),
      time: m[2] || "",
    });
  }
  if (matches.length === 0) return null;

  const items = [];
  for (let i = 0; i < matches.length; i++) {
    const start = matches[i];
    const endIdx = i + 1 < matches.length ? matches[i + 1].index : body.length;
    const block = body.slice(start.headerEnd, endIdx);

    // ブロック内の価格行を抽出（「1,078円」「0円」「無料」など）
    const priceCandidates = [];
    const priceRe = /(?:^|\t|\s)([\d,]+)\s*円(?=\t|\s|$|リンク作成|アフィリエイト)/g;
    let pm;
    while ((pm = priceRe.exec(block)) !== null) {
      priceCandidates.push(normalizePrice(pm[1]));
    }
    const price = priceCandidates.length > 0 ? priceCandidates[priceCandidates.length - 1] : 0;

    // 各行をトリムして作品名・サークル名・ジャンルを抽出
    const rawLines = block
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0);

    let title = "";
    let circle = "";
    let genre = "";
    const metaLines = [];

    for (const line of rawLines) {
      // 「評価する\t投稿する\tクレジットカード\t1,078円\tリンク作成」等のアクション行に到達したら終了
      if (
        line.includes("評価する") ||
        line.includes("リンク作成") ||
        line.includes("投稿する") ||
        line === "DL" ||
        line === "視聴" ||
        line === "プレイ" ||
        line === "ブラウザ視聴" ||
        line === "ダウンロード" ||
        /^[\d,]+円$/.test(line)
      ) {
        if (metaLines.length > 0) break;
        continue;
      }
      metaLines.push(line.replace(/\t+/g, " ").trim());
    }

    if (metaLines.length === 0) continue;

    // 1行目が「作品名 [サークル名]」形式か判定（O(n)文字列走査）
    const first = metaLines[0];
    const splitRes = splitTitleAndCircle(first);
    if (splitRes) {
      title = sanitizeTitle(splitRes.title);
      circle = sanitizeTitle(splitRes.circle);
    } else {
      title = sanitizeTitle(first);
    }

    // 後続行からサークル名・ジャンルを抽出（レーティング行は読み飛ばす）
    for (let j = 1; j < metaLines.length; j++) {
      const ln = metaLines[j];
      if (!ln) continue;
      // 2行目が作品名の重複ならスキップ
      if (ln === title || (first.startsWith(ln) && ln.length >= 2)) continue;
      if (DLSITE_RATING_LABELS.has(ln)) continue;
      if (!circle) {
        circle = sanitizeTitle(ln);
      } else if (ln === circle) {
        continue;
      } else if (!genre) {
        genre = sanitizeTitle(ln);
      }
    }

    if (!title) continue;
    items.push(
      normalizeItem(
        {
          date: start.date,
          time: start.time,
          title,
          circle,
          genre,
          price,
          code: extractWorkCode(block),
        },
        items.length
      )
    );
  }

  return items.length > 0 ? items : null;
}

const DLSITE_NOISE_LINES = new Set([
  "作品",
  "並び替え",
  "アプリで開く",
  "DL",
  "視聴",
  "プレイ",
  "ブラウザ視聴",
  "ダウンロード",
  "評価",
  "評価する",
  "レビュー",
  "投稿する",
  "アフィリエイトリンク作成",
  "リンク作成",
  "クレジットカード",
  "前払い",
  "コンビニ",
  "ポイント",
  "PayPay",
  "atone",
  "paidy",
]);

function cleanMobileGenre(raw) {
  let g = sanitizeTitle(raw);
  g = g.replace(/^(全年齢|R-15|R15|R-18|R18|18禁|成年)/, "");
  g = g.replace(/(ブラウザ専用|PC専用|スマホ専用)$/, "");
  return g.trim();
}

function parseDlsiteMobilePage(rawText) {
  // スマホ版: 「価格円/ 支払い方法」「購入日: YYYY/MM/DD HH:MM」の並びをアンカーに抽出
  if (!/購入日[：:]\s*\d{4}[\/年.\-]\d{1,2}[\/月.\-]\d{1,2}/.test(rawText)) {
    return null;
  }

  const lines = rawText.split(/\r?\n/).map((l) => l.trim());
  const items = [];
  let buf = [];

  const flushRecord = (recordLines, date, time) => {
    // 末尾のページ件数表示や先頭ノイズを除外
    const cleaned = recordLines.filter((l) => {
      if (!l) return false;
      if (DLSITE_NOISE_LINES.has(l)) return false;
      if (/^\d+\s*件中\s*\d+/.test(l)) return false;
      return true;
    });
    if (cleaned.length === 0) return;

    // 価格行「1,078円/ クレジットカード」「0円/ -」「0円/ 前払い」等を検出（支払い方法は捨てる）
    let priceIdx = -1;
    let price = 0;
    for (let i = 0; i < cleaned.length; i++) {
      const pm = cleaned[i].match(/^([\d,]+)\s*円(?:\s*[/／].*)?$/);
      if (pm) {
        priceIdx = i;
        price = normalizePrice(pm[1]);
        break;
      }
    }

    const headLines = priceIdx >= 0 ? cleaned.slice(0, priceIdx) : cleaned;
    const tailLines = priceIdx >= 0 ? cleaned.slice(priceIdx + 1) : [];
    if (headLines.length === 0) return;

    let title = "";
    let circle = "";
    const first = headLines[0];
    const splitRes = splitTitleAndCircle(first);
    if (splitRes) {
      title = sanitizeTitle(splitRes.title);
      circle = sanitizeTitle(splitRes.circle);
    } else {
      title = sanitizeTitle(first);
    }

    for (let j = 1; j < headLines.length; j++) {
      const ln = headLines[j];
      if (!ln || ln === title || ln === circle) continue;
      if (!circle) circle = sanitizeTitle(ln);
    }

    let genre = "";
    for (const ln of tailLines) {
      if (!ln) continue;
      const g = cleanMobileGenre(ln);
      if (g) {
        genre = g;
        break;
      }
    }

    if (!title || DLSITE_NOISE_LINES.has(title)) return;
    items.push(
      normalizeItem(
        { date, time, title, circle, genre, price, code: extractWorkCode(recordLines.join(" ")) },
        items.length
      )
    );
  };

  for (const line of lines) {
    const dm = line.match(/^購入日[：:]\s*(\d{4}[\/年.\-]\d{1,2}[\/月.\-]\d{1,2})(?:[ \t]+(\d{1,2}:\d{2}))?$/);
    if (dm) {
      const date = normalizeDate(dm[1]);
      const time = dm[2] || "";
      flushRecord(buf, date, time);
      buf = [];
      continue;
    }
    if (!line || DLSITE_NOISE_LINES.has(line) || /^\d+\s*件中\s*\d+/.test(line)) {
      continue;
    }
    buf.push(line);
  }

  return items.length > 0 ? items : null;
}

export function parsePurchaseData(rawText) {
  const trimmed = String(rawText ?? "").trim();
  if (!trimmed) {
    return { items: [], format: "empty", error: "入力が空です。" };
  }

  // 0a. DLsite 購入履歴ページ全選択コピペ形式（PC版）を最優先で解析
  const dlsiteCopied = parseDlsiteCopiedPage(trimmed);
  if (dlsiteCopied && dlsiteCopied.length > 0) {
    return { items: dlsiteCopied, format: "DLsite購入履歴ページ（PC）" };
  }

  // 0b. DLsite 購入履歴コピペ形式（スマホ版）を解析
  const dlsiteMobile = parseDlsiteMobilePage(trimmed);
  if (dlsiteMobile && dlsiteMobile.length > 0) {
    return { items: dlsiteMobile, format: "DLsite購入履歴（スマホ）" };
  }

  // 1. JSON 試行
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    try {
      const items = parseJson(trimmed);
      if (items.length > 0) {
        return { items, format: "JSON" };
      }
      return { items: [], format: "JSON", error: "JSON内に有効な作品データが見つかりませんでした。" };
    } catch {
      // JSON でなければ後続パーサーへフォールバック
    }
  }

  // 2. HTML 試行
  if (/<(table|tr|div|a|html|body)\b/i.test(trimmed)) {
    const items = parseHtml(trimmed);
    if (items.length > 0) {
      return { items, format: "HTML" };
    }
  }

  // 3. CSV / TSV / テキスト
  const items = parsePlainOrCsv(trimmed);
  if (items.length > 0) {
    return { items, format: "テキスト/表" };
  }

  return {
    items: [],
    format: "unknown",
    error: "作品データを認識できませんでした。日付・作品名・金額の形式や、JSON/HTML内容をご確認ください。",
  };
}

export function filterItemsByYear(items, yearFilter) {
  if (!yearFilter || yearFilter === "all") return items;
  return items.filter((item) => !item.date || item.date.startsWith(`${yearFilter}-`));
}

// すぐ体験できる架空の「煩悩あるある」サンプルデータ（実在作品ではない）
export function getDemoItems() {
  const raw = [
    { date: "2026-01-12", title: "正月セールで勢い買いした長編ドット絵RPG", price: 1980, code: "RJ000001" },
    { date: "2026-02-14", title: "バレンタインだからと衝動的に買った添い寝音声", price: 1320, code: "RJ000002" },
    { date: "2026-03-08", title: "クーポン期限3時間前に滑り込んだ短編集", price: 550, code: "RJ000003" },
    { date: "2026-04-29", title: "GWに遊ぶつもりで積んだままの戦略SLG", price: 2420, code: "RJ000004" },
    { date: "2026-05-19", title: "深夜2時に耳元で癒されたかったASMR", price: 1650, code: "RJ000005" },
    { date: "2026-06-27", title: "梅雨の気分転換と称して買ったボイスドラマ", price: 1100, code: "RJ000006" },
    { date: "2026-07-15", title: "夏休み前セールでカートに詰めたローグライク", price: 1540, code: "RJ000007" },
    { date: "2026-08-18", title: "サマーキャンペーンの魔法に負けた大作コミック", price: 990, code: "RJ000008" },
    { date: "2026-09-22", title: "寝落ち用と言い訳して揃えた環境音シリーズ", price: 770, code: "RJ000009" },
    { date: "2026-10-31", title: "深夜テンションでポチったホラー系ノベルゲーム", price: 1760, code: "RJ000010" },
    { date: "2026-11-28", title: "ブラックフライデーで理性を手放した豪華版", price: 3300, code: "RJ000011" },
    { date: "2026-12-24", title: "今年の自分へのご褒美と称した総集編パック", price: 2640, code: "RJ000012" },
  ];
  return raw.map((item, idx) => normalizeItem(item, idx));
}
