import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import getPort from 'get-port';
import puppeteer from 'puppeteer';
import resolve from 'resolve';
import { config, fxAddonUUID, getHeader } from '../e2e/scripts/utils.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const TABLES = ['request', 'sendHeader', 'receiveHeader', 'receiveBody'];

const BACKGROUND_JS = '// noop\n';
const SEED_HTML =
  '<!doctype html><meta charset="utf-8"><title>seed</title><script src="seed.js"></script>';
// 假扩展页面里没有 webextension-polyfill，统一用回调形式的 chrome.storage
const SEED_JS = `window.__storage = {
  get: keys =>
    new Promise((resolve, reject) => {
      chrome.storage.local.get(keys, result => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
        } else {
          resolve(result);
        }
      });
    }),
  set: items =>
    new Promise((resolve, reject) => {
      chrome.storage.local.set(items, () => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
        } else {
          resolve();
        }
      });
    }),
};
`;

export function createTempDir(prefix) {
  return mkdtempSync(path.join(os.tmpdir(), prefix));
}

export function removeDir(dir) {
  rmSync(dir, { recursive: true, force: true });
}

function getDistDir(browserKey) {
  const dir = browserKey.startsWith('edge_')
    ? `dist_${browserKey.replace('edge_', 'chrome_')}`
    : `dist_${browserKey}`;
  return path.join(__dirname, `../../${dir}`);
}

function readRealManifest(browserKey) {
  return JSON.parse(
    readFileSync(path.join(getDistDir(browserKey), 'manifest.json'), 'utf8'),
  );
}

/**
 * 往 dir 里写一个只用来造数据的假扩展。
 *
 * 必须和真实产物同源，否则 indexedDB / storage.local 不共享：
 * - Chrome / Edge 的未打包扩展 ID 由目录绝对路径推导，所以真实产物也要装进同一个 dir
 * - Firefox 靠 manifest 里的 gecko id，这里直接复用真实 manifest 的
 */
export function writeFakeExtension(dir, browserKey) {
  const real = readRealManifest(browserKey);
  const manifest = {
    manifest_version: real.manifest_version,
    name: 'Header Editor Seed',
    version: '0.0.0',
    permissions: ['storage'],
    // 空 background 只为让 puppeteer 拿到 target，用它解析出扩展 ID
    background: real.background?.service_worker
      ? { service_worker: 'background.js' }
      : { scripts: ['background.js'] },
  };
  if (real.browser_specific_settings) {
    manifest.browser_specific_settings = real.browser_specific_settings;
  }

  mkdirSync(dir, { recursive: true });
  writeFileSync(
    path.join(dir, 'manifest.json'),
    JSON.stringify(manifest, null, 2),
  );
  writeFileSync(path.join(dir, 'background.js'), BACKGROUND_JS);
  writeFileSync(path.join(dir, 'seed.html'), SEED_HTML);
  writeFileSync(path.join(dir, 'seed.js'), SEED_JS);
}

/** 用真实构建产物替换 dir 里的内容，路径不变则扩展 ID 不变 */
export function installRealExtension(dir, browserKey) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  cpSync(getDistDir(browserKey), dir, { recursive: true });
}

async function openExtensionPage(browser, baseTarget, file) {
  await sleep(1000);
  let url = `moz-extension://${fxAddonUUID}/${file}`;
  if (baseTarget) {
    url = await baseTarget.evaluate(
      `chrome.runtime.getURL(${JSON.stringify(file)})`,
    );
  }
  const page = await browser.newPage();
  if (url.startsWith('moz-extension://')) {
    // Firefox 不会 resolve goto
    page.goto(url, { timeout: 0 }).catch(() => {});
    await sleep(500);
  } else {
    await page.goto(url);
  }
  if (file === 'popup.html') {
    await page.waitForSelector('#root');
  } else {
    await page.waitForFunction('document.readyState === "complete"');
  }
  return page;
}

/** 用指定 profile 目录启动浏览器，加载 pathToExtension 里的未打包扩展 */
export async function launch(
  browserKey,
  { pathToExtension, userDataDir, page: file = 'popup.html' },
) {
  const manifest = JSON.parse(
    readFileSync(path.join(pathToExtension, 'manifest.json'), 'utf8'),
  );
  const headless = 'headless' in config ? config.headless : true;

  let browser;
  let baseTarget = null;

  if (browserKey.startsWith('firefox')) {
    const addonID = manifest.browser_specific_settings.gecko.id;
    const pResolve = promisify(resolve);
    const webExtRoot = await pResolve('web-ext');
    const { connect } = await import(
      `file://${path.join(path.dirname(webExtRoot), 'lib/firefox/remote.js')}`
    );
    const rppPort = await getPort();
    browser = await puppeteer.launch({
      headless,
      browser: 'firefox',
      executablePath: config.firefoxPath ? config.firefoxPath : undefined,
      userDataDir,
      args: [
        `--start-debugger-server=${rppPort}`,
        '--remote-allow-system-access',
      ],
      extraPrefsFirefox: {
        'devtools.chrome.enabled': true,
        'devtools.debugger.prompt-connection': false,
        'devtools.debugger.remote-enabled': true,
        'toolkit.telemetry.reportingpolicy.firstRun': false,
        // 固定 uuid，保证重启后 moz-extension 源不变，storage / indexedDB 才能复用
        'extensions.webextensions.uuids': `{"${addonID}": "${fxAddonUUID}"}`,
      },
    });
    const rdp = await connect(rppPort);
    await rdp.installTemporaryAddon(pathToExtension);
  } else {
    // CI 上没有 config.json，Edge 走 action 里注入的 EDGE_PATH
    const executablePath = browserKey.startsWith('edge_')
      ? config.edgePath || process.env.EDGE_PATH
      : config.chromePath;
    browser = await puppeteer.launch({
      executablePath: executablePath ? executablePath : undefined,
      headless,
      userDataDir,
      args: [
        `--disable-extensions-except=${pathToExtension}`,
        `--load-extension=${pathToExtension}`,
        '--no-sandbox',
      ],
    });
    if (manifest.background.scripts) {
      const target = await browser.waitForTarget(
        t => t.type() === 'background_page',
      );
      baseTarget = await target.page();
    } else if (manifest.background.service_worker) {
      const target = await browser.waitForTarget(
        t => t.type() === 'service_worker' && t.url().endsWith('background.js'),
      );
      baseTarget = await target.worker();
    }
  }

  const page = await openExtensionPage(browser, baseTarget, file);
  return { browser, page };
}

/**
 * 在假扩展页面里造出旧版本状态。
 *
 * profile 是全新的、假扩展也没有业务 background，所以这里不会遇到已存在的库，
 * 也不会有别的上下文抢着开库，直接按 dbVersion 建库写数据即可。
 */
export async function seedLegacyState(
  page,
  { dbVersion, rows, storage, localStorage },
) {
  await page.evaluate(
    async ({ dbVersion, rows, storage, localStorage, TABLES }) => {
      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open('headereditor', dbVersion);
        req.onupgradeneeded = () => {
          const database = req.result;
          TABLES.forEach(table => {
            if (!database.objectStoreNames.contains(table)) {
              database.createObjectStore(table, {
                keyPath: 'id',
                autoIncrement: true,
              });
            }
          });
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });

      await new Promise((resolve, reject) => {
        const tx = db.transaction(TABLES, 'readwrite');
        Object.entries(rows).forEach(([table, list]) => {
          const os = tx.objectStore(table);
          list.forEach(rule => os.add(rule));
        });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
      db.close();

      if (storage) {
        await window.__storage.set(storage);
      }
      if (localStorage) {
        Object.entries(localStorage).forEach(([key, value]) => {
          window.localStorage.setItem(
            key,
            typeof value === 'string' ? value : JSON.stringify(value),
          );
        });
      }
    },
    { dbVersion, rows, storage, localStorage, TABLES },
  );
}

/** 读出当前数据库里的全部规则、storage.local 全量、以及升级相关的 localStorage key */
export async function readState(page) {
  return page.evaluate(async TABLES => {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open('headereditor');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const rules = {};
    for (const table of TABLES) {
      rules[table] = await new Promise((resolve, reject) => {
        const req = db
          .transaction([table], 'readonly')
          .objectStore(table)
          .getAll();
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    }
    db.close();

    const storage = await browser.storage.local.get(null);
    const localStorage = {};
    ['groups', 'dl_history'].forEach(key => {
      const value = window.localStorage.getItem(key);
      if (value !== null) {
        localStorage[key] = value;
      }
    });
    return { rules, storage, localStorage };
  }, TABLES);
}

export async function waitForVersionMark(page, expected = 3, timeout = 60000) {
  const start = Date.now();
  let current;
  while (Date.now() - start < timeout) {
    current = await page.evaluate(() =>
      browser.storage.local.get('version_mark').then(r => r.version_mark),
    );
    if (current === expected) {
      return;
    }
    await sleep(300);
  }
  throw new Error(`version_mark is ${current}, expected ${expected}`);
}

/** 规则要等 background 把 DNR / webRequest 注册完才生效，轮询而不是固定 sleep */
export async function waitForRequestHeader(
  browser,
  name,
  expected,
  timeout = 20000,
) {
  const start = Date.now();
  let header;
  let lastError;
  while (Date.now() - start < timeout) {
    try {
      header = await getHeader(browser);
      if (header[name] === expected) {
        return header;
      }
    } catch (e) {
      // php 内置服务器是单进程的，Chrome 并发预连接时可能直接关连接，重试即可
      lastError = e;
    }
    await sleep(500);
  }
  const detail = lastError ? `, last error: ${lastError.message}` : '';
  throw new Error(
    `header ${name} is ${header?.[name]}, expected ${expected}${detail}`,
  );
}
