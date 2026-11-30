import { existsSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import getPort from 'get-port';
import puppeteer from 'puppeteer';
import resolve from 'resolve';

export const testServer = 'http://127.0.0.1:8899/';
export const fxAddonUUID = 'f492d714-700a-4402-8b96-4ec9e829332d';

const browserList = {};

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const config = (() => {
  const configPath = path.join(__dirname, 'config.json');
  if (!existsSync(configPath)) {
    return {};
  }
  return JSON.parse(readFileSync(configPath, 'utf8'));
})();

function getExecutablePath(name) {
  const path = process.env.PATH.split(':');
  for (const p of path) {
    const fullPath = path.join(p, name);
    if (existsSync(fullPath)) {
      console.log(`Found ${name} at ${fullPath}`);
      return fullPath;
    }
  }
}

async function createBrowser(browserKey, pathToExtension) {
  const browserType =
    browserKey.indexOf('firefox') === 0 ? 'firefox' : 'chrome';

  const headless = 'headless' in config ? config.headless : true;

  if (browserType === 'firefox') {
    const manifest = await readFile(
      path.join(pathToExtension, 'manifest.json'),
      'utf8',
    );
    const addonID = JSON.parse(manifest).browser_specific_settings.gecko.id;
    const pResolve = promisify(resolve);
    const webExtRoot = await pResolve('web-ext');
    const { connect } = await import(
      'file://' + path.join(path.dirname(webExtRoot), 'lib/firefox/remote.js')
    );

    const rppPort = await getPort();
    const executablePath = config.firefoxPath ? config.firefoxPath : undefined;
    console.log(
      `📱 launch ${browserKey} from ${executablePath || 'default path'}`,
    );
    const browser = await puppeteer.launch({
      headless,
      browser: 'firefox',
      executablePath,
      args: [
        `--start-debugger-server=${rppPort}`,
        '--remote-allow-system-access',
      ],
      extraPrefsFirefox: {
        'devtools.chrome.enabled': true,
        'devtools.debugger.prompt-connection': false,
        'devtools.debugger.remote-enabled': true,
        'toolkit.telemetry.reportingpolicy.firstRun': false,
        'extensions.webextensions.uuids': `{"${addonID}": "${fxAddonUUID}"}`,
      },
    });
    const rdp = await connect(rppPort);
    await rdp.installTemporaryAddon(pathToExtension);
    return browser;
  } else {
    let executablePath;
    if (browserKey.startsWith('edge_')) {
      if (config.edgePath) {
        executablePath = config.edgePath;
      } else if (process.env.EDGE_PATH) {
        executablePath = process.env.EDGE_PATH;
      } else {
        executablePath = getExecutablePath('microsoft-edge');
      }
    } else if (config.chromePath) {
      executablePath = config.chromePath;
    }

    console.log(
      `📱 launch ${browserKey} from ${executablePath || 'default path'}`,
    );
    return puppeteer.launch({
      executablePath,
      headless,
      args: [
        `--disable-extensions-except=${pathToExtension}`,
        `--load-extension=${pathToExtension}`,
        '--no-sandbox',
      ],
    });
  }
}

export async function getBrowserClient(browserKey) {
  if (typeof browserList[browserKey] !== 'undefined') {
    return browserList[browserKey];
  }

  let extDir = `dist_${browserKey}`;
  if (browserKey.startsWith('edge_')) {
    extDir = `dist_${browserKey.replace('edge_', 'chrome_')}`;
  }

  const pathToExtension = path.join(__dirname, `../../../${extDir}`);

  const manifest = JSON.parse(
    readFileSync(path.join(pathToExtension, 'manifest.json'), 'utf8'),
  );

  const browser = await createBrowser(browserKey, pathToExtension);

  const openPopup = async baseTarget => {
    await sleep(1000);
    let url = `moz-extension://${fxAddonUUID}/popup.html`;
    if (baseTarget) {
      url = await baseTarget.evaluate('chrome.runtime.getURL("popup.html")');
    }
    const page = await browser.newPage();
    if (url.startsWith('moz-extension://')) {
      // Firefox will not resolve goto
      page.goto(url, { timeout: 0 }).catch(() => {
        // ignore
      });
      await sleep(300);
    } else {
      await page.goto(url);
    }
    await page.waitForSelector('#root');
    return page;
  };

  if (!browserKey.startsWith('firefox')) {
    // Chrome like
    if (manifest.background.scripts) {
      const backgroundPageTarget = await browser.waitForTarget(
        target => target.type() === 'background_page',
      );
      const page = await backgroundPageTarget.page();
      const popup = await openPopup(page);
      browserList[browserKey] = {
        browserType: 'chrome',
        type: 'page',
        target: page,
        browser,
        popup,
      };
      return browserList[browserKey];
    }

    if (manifest.background.service_worker) {
      const workerTarget = await browser.waitForTarget(
        // Assumes that there is only one service worker created by the extension and its URL ends with background.js.
        target =>
          target.type() === 'service_worker' &&
          target.url().endsWith('background.js'),
      );
      const worker = await workerTarget.worker();
      const popup = await openPopup(worker);
      browserList[browserKey] = {
        browserType: 'chrome',
        type: 'worker',
        target: worker,
        browser,
        popup,
      };
      return browserList[browserKey];
    }
  } else {
    // Firefox has no 'background_page' target
    const popup = await openPopup();
    browserList[browserKey] = {
      browserType: 'firefox',
      type: 'none',
      browser,
      popup,
    };
    return browserList[browserKey];
  }
}

export async function cleanup() {
  for (const client of Object.values(browserList)) {
    try {
      if (client.popup && !client.popup.isClosed()) {
        await client.popup.close();
      }
      await client.browser.close().catch(() => {});
    } catch (error) {
      console.log('Cleanup error:', error.message);
    }
  }
}

export async function waitTestServer() {
  // Check if test server is running
  while (true) {
    try {
      const res = await fetch(`${testServer}health-check.php`);
      if (String(await res.text()).includes('It works!')) {
        break;
      }
      // Sleep 1 second
      await sleep(1000);
    } catch (error) {
      console.log('Test server is not running, retrying...', error);
      await sleep(1000);
    }
  }
}

export function runTest(keys, cb) {
  for (const key of keys) {
    it(key, () => {
      const client = browserList[key];
      if (!client) {
        return Promise.resolve();
      }
      return cb(client);
    });
  }
}

export function callBackgroundApi(popup, action) {
  return popup.evaluate(
    `browser.runtime.sendMessage(${JSON.stringify(action)})`,
  );
}

export async function saveRule(popup, rule) {
  const resp = await callBackgroundApi(popup, {
    method: 'save_rule',
    rule,
  });
  let tabName = '';
  switch (rule.ruleType) {
    case 'cancel':
    case 'redirect':
      tabName = 'request';
      break;
    case 'modifySendHeader':
      tabName = 'sendHeader';
      break;
    case 'modifyReceiveHeader':
    case 'redirectAtResponse':
      tabName = 'receiveHeader';
      break;
    case 'modifyReceiveBody':
      tabName = 'receiveBody';
      break;
    default:
      break;
  }

  return {
    id: resp.id,
    remove: () =>
      callBackgroundApi(popup, {
        method: 'del_rule',
        id: resp.id,
        type: tabName,
      }),
  };
}

export function setPref(popup, key, value) {
  return callBackgroundApi(popup, {
    method: 'set_pref',
    key,
    value,
  });
}

export async function getPageValue(browser, url) {
  const page = await browser.newPage();
  await page.goto(`${testServer}${url}`);
  await page.waitForSelector('#value');
  await sleep(200);
  const value = await page.$eval('#value', el => el.value);
  await page.close();
  return value;
}

export async function getHeader(browser, extraQuery = '') {
  const value = await getPageValue(browser, 'get-header.php?' + extraQuery);
  return JSON.parse(value);
}

export async function getQuery(browser, rawQuery) {
  const value = await getPageValue(browser, 'get-query.php?' + rawQuery);
  return JSON.parse(value);
}

/**
 * 在页面上下文用同源 fetch 读取响应头。
 *
 * 不能用 Puppeteer 的 resp.headers()：那是 CDP 的 Network.responseReceived，
 * 只包含网络层原始头，看不到 webRequest / DNR 修改过的响应头。
 * 页面 JS 的 fetch 拿到的是扩展处理之后的头，同源请求也不会被 CORS 过滤。
 */
export async function getResponseHeader(browser, url) {
  const page = await browser.newPage();
  try {
    await page.goto(`${testServer}health-check.php`);
    return await page.evaluate(async target => {
      const res = await fetch(target);
      const headers = {};
      res.headers.forEach((value, key) => {
        headers[key] = value;
      });
      return headers;
    }, url);
  } finally {
    await page.close();
  }
}
