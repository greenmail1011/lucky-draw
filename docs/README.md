# 尾牙摩彩（Firebase + GitHub Pages 版）

純靜態網頁，資料存在 Firebase Firestore，所有手機即時同步。

- 報到頁（給大家掃）：`https://greenmail1011.github.io/lucky-draw/`
- 主持人頁：`https://greenmail1011.github.io/lucky-draw/admin.html`（只有 greenmail101101@gmail.com 的 Google 帳號能登入）

## 架構
- `firebase-config.js`：Firebase 網頁設定（公開值，非機密）與主持人 Email
- `firestore.rules`：安全規則（貼到 Firebase 主控台 → Firestore → 規則 → 發布）
  - 券號為文件 ID → 券號唯一；一支手機（匿名登入 uid）只能報到一次
  - 手機末三碼只有主持人讀得到；未公布的抽獎結果只有主持人讀得到
- `index.html`：手機報到與即時結果；`admin.html`：抽獎、獎項、名單、設定

## 使用
1. 開主持人頁登入（建議用另一個瀏覽器／無痕視窗）。
2. 「獎項」新增獎項；「設定」可匯入有效券號、顯示報到 QR Code。
3. 活動前先彩排，結束後到「設定」→「清除全部報到與抽獎」。

## 注意
抽獎在主持人瀏覽器內執行（使用 crypto 亂數），結果寫入 Firestore 再公布。
