# DL煩悩除夜の鐘

今年（または全期間）に購入した作品を「煩悩のお札」に見立て、除夜の鐘の音と燃焼パーティクル演出によって画面上で浄化・供養し、件数や金額を含めた結果証を X（Twitter）へ共有できる静的 Web サイトです。

実際の購入履歴やライブラリが削除されることは一切ありません。本サイトは非公式ツールであり、DLsite（株式会社エイシス）とは一切関係ありません。

## 起動方法

ビルド不要の静的 HTML / CSS / JavaScript（ES Modules）構成です。ローカルで開く場合は簡易 HTTP サーバー経由で起動してください。

```powershell
cd dlsite-bonnou
npx --yes serve .
```

または Python を利用する場合:

```powershell
python -m http.server 8080
```

## 主な機能

1. **取り込み**
   - PCブラウザの DLsite 購入履歴ページを全選択コピー（`Ctrl + A` → `Ctrl + C`）してそのまま貼り付け
   - 複数月をまとめる追記モード、対象年フィルタ（2026年 / 2025年 / すべて）
   - デモ（12件）での即時体験
   - ローカルファイル読込（`.json` / `.html` / `.csv` / `.tsv` / `.txt`、ドロップ対応）
   - 手動追加、JSONバックアップ
2. **浄化**
   - Web Audio API で合成した梵鐘（除夜の鐘）サウンド（ON/OFF切替可）
   - 鐘またはお札クリックによる朱印押印・燃焼パーティクル演出
   - 一括浄化、1件戻し（Undo）、全件戻し
3. **共有**
   - 1200x630 の結果証 PNG カード自動生成（保存 / クリップボードコピー）
   - プライバシー設定（金額の概算・非表示、作品名のデフォルト非表示）
   - X（Twitter）Web Intent（`https://x.com/intent/tweet`）による投稿起動と280ウェイト自動調整

## セキュリティ・プライバシー

- 購入履歴データの外部送信は行いません（Webフォントのみ Google Fonts から読み込みます）。
- データは現在のタブ内（`sessionStorage`）にのみ保持され、タブを閉じると消去されます。
- 動的 DOM 生成は `document.createElement` と `textContent` のみを使用し、HTML 入力は `DOMParser` で安全に解析します。
- `Content-Security-Policy`（`connect-src 'none'`、`script-src 'self'`）および `referrer: no-referrer` を設定しています。

## ライセンス

MIT License（[LICENSE](./LICENSE) を参照）

## 画像出典

取り込み手順に掲載している絞り込み画面のスクリーンショット: `https://www.dlsite.com/maniax/mypage/userbuy`
