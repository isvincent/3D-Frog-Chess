# 🐸 荷塘青蛙棋 3D（Frog Pond Chess 3D）

在 3D 荷塘裡玩益智棋：**青蛙過河 3對3、4對4** 與 **5×5 荷塘青蛙跳棋**。
內建 AI 解題提示、日夜光影、可愛的動物與人物互動，支援手機／平板／電腦（RWD），
並可安裝成 App、**離線遊玩（PWA）**。純前端、免建置，直接放上 GitHub Pages 就能玩。

<p align="center">
  <img src="icons/icon-512.png" width="160" alt="荷塘青蛙棋 3D 圖示">
</p>

---

## ✨ 功能特色

| 類別 | 內容 |
| --- | --- |
| 🎮 三種模式 | 經典 3對3（最少 15 步）、進階 4對4（最少 24 步）、5×5 青蛙跳棋（目標只剩 1 隻） |
| 💡 AI 智慧提示 | 過河模式以 **BFS** 算出最短解並告訴你「還差幾步」；跳棋模式以 **DFS + 死局記憶** 找出能剩 1 隻的路線 |
| ↩️ 棋局操作 | 悔棋、重新開始、過關後「下一關」、個人最佳紀錄（存在瀏覽器） |
| 🌅 場景互動 | 白天／黃昏／夜晚、石燈籠、水車、帆船、企鵝、無尾熊、小黃鴨、小白兔、老爺爺、小荷 |
| 🎵 即時音效 | Tone.js 即時合成，不需要任何音檔；可靜音、可關環境水聲 |
| 📱 RWD | 手機直向／橫向、平板、桌機各有專屬版面；鏡頭會依螢幕比例自動對焦整個棋盤 |
| 📦 PWA | 可安裝到主畫面或桌面、離線遊玩、有新版本時自動提示更新 |
| ⌨️ 快捷鍵 | `H` 提示、`U` / `Ctrl+Z` 悔棋、`R` 重來、`1` `2` `3` 換模式、`D` 儀表板、`M` 靜音、`N` 日夜、`V` 全景、`B` 棋盤、`?` 說明、`Esc` 關閉 |
| ♿ 無障礙 | 鍵盤可操作、ARIA 標籤、焦點樣式、尊重「減少動態效果」系統設定 |

---

## 📁 專案結構

```
frog-pond-3d/
├── index.html              # 首頁（遊戲主畫面）
├── manifest.webmanifest    # PWA 設定：名稱、圖示、顯示模式、捷徑
├── sw.js                   # Service Worker：離線快取與版本更新
├── .nojekyll               # 讓 GitHub Pages 原樣提供所有檔案
├── .gitignore
├── README.md
├── css/
│   └── style.css           # 全部樣式與 RWD 斷點（不依賴 CSS 框架）
├── js/
│   ├── main.js             # 3D 場景、棋局流程、互動、鏡頭適配、動畫迴圈
│   ├── solver.js           # 遊戲規則與 AI 解題器（純函式，可單獨測試）
│   ├── audio.js            # Tone.js 音效引擎
│   └── pwa.js              # SW 註冊、安裝按鈕、更新提示、離線提示
└── icons/
    ├── icon.svg            # 向量圖示（瀏覽器分頁）
    ├── favicon-32.png
    ├── icon-192.png        # PWA 圖示
    ├── icon-512.png
    ├── maskable-512.png    # Android 自適應圖示（含安全區）
    └── apple-touch-icon.png# iOS 主畫面圖示
```

---

## 🚀 上傳到 GitHub 並開啟 GitHub Pages

### 方法 A：用網頁上傳（不需要安裝 Git）

1. 登入 GitHub → 右上角 **＋** → **New repository**，名稱例如 `frog-pond-3d`，設為 **Public** → **Create repository**。
2. 在新倉庫頁面點 **uploading an existing file**，把 `frog-pond-3d` 資料夾**裡面的所有檔案與資料夾**拖進去（不是拖整個外層資料夾）。
   > ⚠️ `.nojekyll`、`.gitignore` 是隱藏檔，Windows 請先在檔案總管開啟「顯示隱藏的項目」再拖曳。
3. 按 **Commit changes**。
4. 到 **Settings → Pages**：Source 選 **Deploy from a branch**，Branch 選 **main** / **/(root)** → **Save**。
5. 約 1 分鐘後，網址會是：`https://<你的帳號>.github.io/frog-pond-3d/`

### 方法 B：用 Git 指令

```bash
cd frog-pond-3d
git init
git add .
git commit -m "荷塘青蛙棋 3D 初版"
git branch -M main
git remote add origin https://github.com/<你的帳號>/frog-pond-3d.git
git push -u origin main
```

再依方法 A 第 4 步開啟 GitHub Pages。

> 💡 GitHub Pages 預設就是 HTTPS，符合 PWA 與 Service Worker 的要求。

---

## 💻 在自己電腦上測試

Service Worker 與 ES Module 不能用 `file://` 直接雙擊開啟，請啟動一個本機伺服器：

```bash
# 擇一即可
python -m http.server 8080
npx serve .
```

然後開啟 <http://localhost:8080>。

- 網址加上 `?debug`（例如 `http://localhost:8080/?debug`）可在主控台使用 `window.__frog` 除錯。
- 網址加上 `?mode=peg5x5`（或 `classic3`、`advanced4`）可直接進入指定模式。

---

## 📦 PWA 說明

| 項目 | 說明 |
| --- | --- |
| 安裝 | Chrome / Edge 會在右上角出現「⬇️ 安裝」按鈕；iPhone / iPad 請用 Safari 的「分享 → 加入主畫面」 |
| 離線 | 第一次連網開啟後，遊戲、Three.js、Tone.js、字型都會被快取，之後沒網路也能玩 |
| 捷徑 | 安裝後長按（或右鍵）App 圖示，可直接選擇 3對3、4對4、5×5 |
| 更新 | 修改網站內容後，**請把 `sw.js` 最上面的 `VERSION` 加一**（例如 `v1.0.0` → `v1.0.1`），玩家下次開啟會看到「有新版本・立即更新」提示 |

快取策略：
- 頁面：網路優先，離線時使用快取。
- 自己的 CSS / JS / 圖示：先用快取立即顯示，同時在背景下載新版（stale-while-revalidate）。
- Three.js、Tone.js（版本已鎖定）：快取優先。
- Google Fonts：先用快取、背景更新。

---

## 🛠️ 自訂與擴充

- **調整規則或新增模式**：編輯 `js/solver.js` 的 `MODES`。過河模式只要給 `start` 陣列與 `minSteps`，AI 會自動適用。
- **修改配色**：`css/style.css` 最上方的 CSS 變數（`--emerald`、`--amber` …）。
- **調整 RWD 斷點**：`style.css` 中 `max-width: 640px`（手機）、`641–1023px`（平板）、`max-height: 520px` 橫向（手機橫拿）。
- **更換函式庫版本**：同時修改 `index.html` 的 import map / script 與 `sw.js` 的 `CDN_ASSETS`，兩邊網址必須完全一致。

---

## 🔧 相較原始版本的優化

- **移除 Tailwind 執行期 CDN**：改用自寫 CSS，載入更快、可完整離線，也不會出現「請勿在正式環境使用」的警告。
- **修正記憶體洩漏**：原本每個水花粒子、波紋、重建棋盤都會新建幾何與材質且不釋放；改為共用資源並在移除時 `dispose()`，長時間遊玩也不會越來越卡。
- **動畫與幀率無關**：粒子與鏡頭補間改用時間差（dt）計算，60Hz、120Hz 螢幕速度一致。
- **修正連點錯誤**：青蛙跳躍中再次點擊不會再產生重疊動畫或位置錯亂。
- **AI 提示升級**：過河模式顯示剩餘步數並標示目標荷葉；跳棋模式由「隨便找一隻能跳的」升級為真正能求出「只剩 1 隻」的搜尋，並在死局時誠實提醒。
- **觸控更好用**：點空荷葉時若只有一隻青蛙能跳過去會直接移動；觸控拖曳容差加大；手機關閉平移避免誤觸。
- **RWD 鏡頭適配**：依螢幕比例與上下介面高度自動拉遠鏡頭、校正畫面中心；手機直向的「棋盤俯視」會把棋盤轉成直的。
- **效能分級**：手機自動降低陰影解析度與像素比，粒子數量設上限；分頁在背景時計時暫停。
- **新增**：玩法說明、個人最佳紀錄、下一關、快捷鍵、載入畫面、WebGL 不支援提示、設定記憶（模式、日夜、靜音）。

---

## 🌐 瀏覽器支援

需支援 WebGL 與 ES Module import map：Chrome / Edge 89+、Safari 16.4+、Firefox 108+。

## 🧰 使用技術

- [Three.js](https://threejs.org/) r160 — 3D 繪圖（OrbitControls 視角控制）
- [Tone.js](https://tonejs.github.io/) 14.8 — 即時音效合成
- [Noto Sans TC](https://fonts.google.com/noto/specimen/Noto+Sans+TC) — 中文字型
- 原生 HTML / CSS / JavaScript（ES Modules），無需打包工具

## 📄 授權

尚未指定授權條款。若要開放他人使用或修改，建議在倉庫加入 `LICENSE` 檔（例如 MIT）。
