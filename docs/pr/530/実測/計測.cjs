// mdmark の CSS と JS を、キャッシュを使用せずに読み込む時間を Windows の Edge で繰り返し計測する。
// 使用方法: node 計測.cjs {1 組の回数} {組の数} {組の間隔（分）}（リポジトリの直下で実行する）
const { execFileSync, spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require(path.resolve("node_modules/playwright-core"));

const EDGE = "/mnt/c/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const POWERSHELL = "/mnt/c/WINDOWS/System32/WindowsPowerShell/v1.0/powershell.exe";
const NAME = "dev-docs-530-measure";
const PROFILE_ROOT = `/mnt/c/Users/shuhe/AppData/Local/Temp/${NAME}`;
const VERSION = fs.readFileSync("mdmark-version.ini", "utf8").split("\n", 1)[0].slice(1);
const BASE = `https://cdn.jsdelivr.net/npm/@shuhei_nishikawa/mdmark@${VERSION}/dist/`;
const PAGE = "http://measure.test/";
// 上限（15 秒）を超えた読み込みの時間も記録するため、4 倍まで待つ
const WAIT_MS = 60_000;
// 計測の途中の記録を commit に混ぜないため、git の管理外に記録し、完了の後に PR ドキュメントへコピーする
const OUT_DIR = path.resolve("tmp/measure");
const OUT = path.join(OUT_DIR, "読み込み時間.txt");
const DONE = path.join(OUT_DIR, "完了.txt");

const [perBatch, batches, intervalMin] = process.argv.slice(2).map(Number);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** このスクリプトが起動した Edge を全て止め、プロファイルを削除する */
const cleanup = async () => {
  const find = `Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" | Where-Object { $_.CommandLine -like '*${NAME}*' }`;
  // WSL から Windows のコマンドの起動は、一時的に失敗することがある
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    try {
      execFileSync(POWERSHELL, ["-NoProfile", "-Command", `${find} | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`], { cwd: "/mnt/c", timeout: 60_000 });
      fs.rmSync(PROFILE_ROOT, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
      return;
    } catch (error) {
      console.log(`${new Date().toISOString()} 片付けの失敗 ${attempt} 回目: ${error.message.split("\n", 1)[0]}`);
      await sleep(attempt * 10_000);
    }
  }
};

const launch = async () => {
  const dir = `${PROFILE_ROOT}/run-${Date.now()}`;
  fs.mkdirSync(dir, { recursive: true });
  const win = execFileSync("wslpath", ["-w", dir]).toString().trim();
  spawn(EDGE, ["--headless=new", "--remote-debugging-port=0", "--no-first-run", "--no-default-browser-check", `--user-data-dir=${win}`], { cwd: "/mnt/c", stdio: "ignore" });
  const file = `${dir}/DevToolsActivePort`;
  for (let i = 0; i < 300 && !fs.existsSync(file); i += 1) await sleep(100);
  await sleep(200);
  const port = fs.readFileSync(file, "utf8").split("\n", 1)[0].trim();
  return chromium.connectOverCDP(`http://127.0.0.1:${port}`);
};

/** `loadInOrder`（mdmark.ts）と同じ順序で読み込み、開始から JS の実行の完了までを計測する */
const measure = async (browser) => {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.route(PAGE, (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html><head></head>" }));
    await page.goto(PAGE);
    return await page.evaluate(
      async ({ base, waitMs }) => {
        const start = performance.now();
        const link = (rel, href) => {
          const element = document.createElement("link");
          element.rel = rel;
          element.href = href;
          document.head.append(element);
          return element;
        };
        const load = async () => {
          link("modulepreload", `${base}index.js`);
          const css = link("stylesheet", `${base}index.css`);
          await new Promise((resolve, reject) => {
            css.onload = resolve;
            css.onerror = () => reject(new Error("css"));
          });
          await import(`${base}index.js`);
          return "ok";
        };
        const wait = new Promise((resolve) => setTimeout(() => resolve("timeout"), waitMs));
        const result = await Promise.race([load().catch(() => "failed"), wait]);
        const ms = performance.now() - start;
        const files = performance.getEntriesByType("resource").filter((entry) => entry.name.startsWith(base));
        return { result, ms: Math.round(ms * 10) / 10, transfer: files.map((entry) => entry.transferSize) };
      },
      { base: BASE, waitMs: WAIT_MS },
    );
  } finally {
    await context.close();
  }
};

const main = async () => {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  for (let batch = 1; batch <= batches; batch += 1) {
    const next = Date.now() + intervalMin * 60_000;
    try {
      const browser = await launch();
      for (let i = 0; i < perBatch; i += 1) {
        const row = await measure(browser);
        fs.appendFileSync(OUT, `${JSON.stringify({ at: new Date().toISOString(), batch, version: VERSION, edge: browser.version(), ...row })}\n`);
      }
      // connectOverCDP の close は接続を切るのみのため、Edge を終える命令を送信する
      await (await browser.newBrowserCDPSession()).send("Browser.close").catch(() => {});
      console.log(`${new Date().toISOString()} 組 ${batch}/${batches} 完了`);
    } catch (error) {
      // 計測の手順の失敗（Edge の起動など）は記録に混ぜず、次の組へ進む
      console.log(`${new Date().toISOString()} 組 ${batch}/${batches} 中断: ${error.stack}`);
    } finally {
      await cleanup();
    }
    if (batch < batches) await sleep(Math.max(0, next - Date.now()));
  }
  fs.writeFileSync(DONE, `${new Date().toISOString()}\n`);
};

void main();
