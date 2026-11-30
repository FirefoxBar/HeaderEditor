import assert from 'node:assert';
import {
  getPageValue,
  getResponseHeader,
  runTest,
  saveRule,
  setPref,
  testServer,
} from './scripts/utils.mjs';

describe('Remove Response Header', () =>
  runTest(
    ['edge_v2', 'chrome_v3', 'firefox_v2', 'firefox_v3'],
    async browser => {
      const { remove } = await saveRule(browser.popup, {
        name: 'test remove request header',
        ruleType: 'modifyReceiveHeader',
        pattern: '^' + testServer,
        matchType: 'regexp',
        isFunction: false,
        enable: true,
        action: {
          name: 'content-security-policy',
          value: '_header_editor_remove_',
        },
      });

      try {
        const headers = await getResponseHeader(
          browser.browser,
          `${testServer}mock-header.php?content-security-policy=base`,
        );

        assert.strictEqual(headers['content-security-policy'], undefined);
      } finally {
        await remove();
      }
    },
  ));

describe('Modify Response Header', () =>
  runTest(
    ['edge_v2', 'chrome_v3', 'firefox_v2', 'firefox_v3'],
    async browser => {
      const key = String(Math.random()).replace('.', '');

      const { remove } = await saveRule(browser.popup, {
        name: 'test modify request header',
        ruleType: 'modifyReceiveHeader',
        pattern: '^' + testServer,
        matchType: 'regexp',
        isFunction: false,
        enable: true,
        action: {
          name: 'content-security-policy',
          value: `script-src 'self' 'nonce-${key}'`,
        },
      });

      try {
        const headers = await getResponseHeader(
          browser.browser,
          `${testServer}mock-header.php?content-security-policy=base`,
        );

        assert.strictEqual(
          headers['content-security-policy'],
          `script-src 'self' 'nonce-${key}'`,
        );
      } finally {
        await remove();
      }
    },
  ));

describe('Redirect at response', () =>
  runTest(
    ['edge_v2', 'chrome_v3', 'firefox_v2', 'firefox_v3'],
    async browser => {
      const key1 = String(Math.random()).replace('.', '');
      const key2 = String(Math.random()).replace('.', '');

      const { remove } = await saveRule(browser.popup, {
        enable: true,
        ruleType: 'redirectAtResponse',
        isFunction: false,
        name: 'test redirect response',
        condition: {
          urlPrefix: `${testServer}match-response-header.php`,
          responseHeaders: [
            {
              header: 'X-Test-Header',
              values: [key1],
            },
          ],
        },
        to: `${testServer}match-response-header.php?header=${key2}`,
        encoding: 'UTF-8',
      });

      try {
        const value = await getPageValue(
          browser.browser,
          `match-response-header.php?header=${key1}`,
        );
        assert.strictEqual(value, JSON.stringify({ header: key2 }));
        const value2 = await getPageValue(
          browser.browser,
          'match-response-header.php?header=OTHER_HEADER',
        );
        assert.strictEqual(value2, JSON.stringify({ header: 'OTHER_HEADER' }));
      } finally {
        await remove();
      }
    },
  ));

describe('Disable Modify Response', () =>
  runTest(['edge_v2', 'chrome_v3', 'firefox_v2'], async browser => {
    const key1 = String(Math.random()).replace('.', '');
    const key2 = String(Math.random()).replace('.', '');

    const { remove } = await saveRule(browser.popup, {
      enable: true,
      ruleType: 'modifyReceiveBody',
      isFunction: false,
      name: 'test modify response',
      condition: {
        url: `${testServer}mock-js.php`,
      },
      body: {
        stage: 'Response',
        value: `document.getElementById("value").value='${key1}';`,
      },
      encoding: 'UTF-8',
    });

    try {
      await setPref(browser.popup, 'modify-body', false);

      const value = await getPageValue(
        browser.browser,
        `js-src.php?value=${key2}`,
      );
      assert.strictEqual(value, key2);
    } finally {
      await remove();
    }
  }));

describe('Modify Response', () =>
  runTest(['edge_v2', 'chrome_v3', 'firefox_v2'], async browser => {
    const key1 = String(Math.random()).replace('.', '');
    const key2 = String(Math.random()).replace('.', '');

    await setPref(browser.popup, 'modify-body', true);

    const { remove } = await saveRule(browser.popup, {
      enable: true,
      ruleType: 'modifyReceiveBody',
      isFunction: false,
      name: 'test modify response',
      condition: {
        url: `${testServer}mock-js.php`,
      },
      body: {
        stage: 'Response',
        value: `document.getElementById("value").value='${key1}';`,
      },
      encoding: 'UTF-8',
    });

    try {
      const value1 = await getPageValue(browser.browser, 'js-src.php');
      assert.strictEqual(value1, key1);

      const value2 = await getPageValue(
        browser.browser,
        `js-src.php?value=${key2}`,
      );
      assert.strictEqual(value2, key2);
    } finally {
      await remove();
    }
  }));

describe('Modify Response Body - headerItems', () =>
  // 修改响应体的规则同时带 headerItems：chrome_v3 没有 webRequest，
  // 走 chrome-response-modifier（Fetch 域）里的 HeaderPlan 分支。
  runTest(['chrome_v3'], async browser => {
    const key = String(Math.random()).replace('.', '');

    await setPref(browser.popup, 'modify-body', true);

    const { remove } = await saveRule(browser.popup, {
      enable: true,
      ruleType: 'modifyReceiveBody',
      isFunction: false,
      name: 'test body rule with headerItems',
      condition: {
        url: `${testServer}mock-js.php`,
      },
      body: {
        stage: 'Response',
        value: `document.getElementById("value").value='${key}';`,
      },
      headerItems: [
        {
          name: 'x-body-header',
          value: key,
          operation: 'set',
        },
      ],
      encoding: 'UTF-8',
    });

    try {
      const page = await browser.browser.newPage();
      const responsePromise = page.waitForResponse(resp =>
        resp.url().includes('mock-js.php'),
      );
      await page.goto(`${testServer}mock-js.php`);
      const response = await responsePromise;
      const headers = response.headers();
      const body = await response.text();
      await page.close();

      assert.strictEqual(headers['x-body-header'], key);
      assert.ok(body.includes(key), 'response body should be modified');
    } finally {
      await remove();
    }
  }));

describe('Modify Response - Custom Function', () =>
  runTest(['edge_v2', 'firefox_v2'], async browser => {
    const key1 = String(Math.random()).replace('.', '');
    const key2 = String(Math.random()).replace('.', '');

    await setPref(browser.popup, 'modify-body', true);

    const { remove } = await saveRule(browser.popup, {
      enable: true,
      ruleType: 'modifyReceiveBody',
      isFunction: true,
      name: 'test modify response with custom function',
      condition: {
        urlPrefix: `${testServer}mock-js.php`,
      },
      body: {
        stage: 'Response',
      },
      code: `return val.replace(/'(.*?)'/, '"${key1}$1${key1}$1"');`,
      encoding: 'UTF-8',
    });

    try {
      const value = await getPageValue(
        browser.browser,
        `js-src.php?value=${key2}`,
      );
      assert.strictEqual(value, `${key1}${key2}${key1}${key2}`);
    } finally {
      await remove();
    }
  }));

// 以下用例使用新格式 headerItems；上面用 action 的用例保留，
// 用于覆盖旧规则的兼容升级路径。响应头通过页面上下文的同源 fetch 读取，
// 这样能看到扩展修改后的值（CDP 的 resp.headers() 只能看到原始网络头）。
describe('Modify Response Header - headerItems', () =>
  runTest(['edge_v2', 'chrome_v3'], async browser => {
    const key = String(Math.random()).replace('.', '');

    const { remove } = await saveRule(browser.popup, {
      name: 'test set response header',
      ruleType: 'modifyReceiveHeader',
      condition: {
        urlPrefix: `${testServer}mock-header.php`,
      },
      isFunction: false,
      enable: true,
      headerItems: [
        {
          name: 'x-test',
          value: key,
          operation: 'set',
        },
      ],
    });

    try {
      const headers = await getResponseHeader(
        browser.browser,
        `${testServer}mock-header.php?x-test=base`,
      );

      // set 会替换掉原有的同名头，而不是追加
      assert.strictEqual(headers['x-test'], key);
    } finally {
      await remove();
    }
  }));

describe('Append Response Header - headerItems', () =>
  runTest(['edge_v2', 'chrome_v3'], async browser => {
    const key = String(Math.random()).replace('.', '');

    const { remove } = await saveRule(browser.popup, {
      name: 'test append response header',
      ruleType: 'modifyReceiveHeader',
      condition: {
        urlPrefix: `${testServer}mock-header.php`,
      },
      isFunction: false,
      enable: true,
      headerItems: [
        {
          name: 'x-test',
          value: key,
          operation: 'append',
        },
      ],
    });

    try {
      const headers = await getResponseHeader(
        browser.browser,
        `${testServer}mock-header.php?x-test=base`,
      );
      const value = headers['x-test'] || '';

      assert.ok(value.includes('base'), 'original value should be kept');
      assert.ok(value.includes(key), 'appended value should be present');
    } finally {
      await remove();
    }
  }));

describe('Remove Response Header - headerItems', () =>
  runTest(
    ['edge_v2', 'chrome_v3', 'firefox_v2', 'firefox_v3'],
    async browser => {
      const { remove } = await saveRule(browser.popup, {
        name: 'test remove response header',
        ruleType: 'modifyReceiveHeader',
        condition: {
          urlPrefix: `${testServer}mock-header.php`,
        },
        isFunction: false,
        enable: true,
        headerItems: [
          {
            name: 'content-security-policy',
            value: '',
            operation: 'remove',
          },
        ],
      });

      try {
        const headers = await getResponseHeader(
          browser.browser,
          `${testServer}mock-header.php?content-security-policy=base`,
        );

        assert.strictEqual(headers['content-security-policy'], undefined);
      } finally {
        await remove();
      }
    },
  ));
