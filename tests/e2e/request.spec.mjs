import assert from 'node:assert';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  getHeader,
  getPageValue,
  runTest,
  saveRule,
  setPref,
  testServer,
} from './scripts/utils.mjs';

describe('Redirect', () =>
  runTest(
    ['edge_v2', 'chrome_v3', 'firefox_v2', 'firefox_v3'],
    async browser => {
      const key = String(Math.random()).replace('.', '');

      const { remove } = await saveRule(browser.popup, {
        name: 'test redirect',
        ruleType: 'redirect',
        pattern: `^${testServer}get(\\d+)/(.*?)$`,
        matchType: 'regexp',
        isFunction: false,
        enable: true,
        to: `${testServer}get-query.php?id=$1&value=$2`,
      });

      try {
        const query = JSON.parse(
          await getPageValue(browser.browser, `get123/test${key}`),
        );
        assert.strictEqual(query['id'], '123');
        assert.strictEqual(query['value'], `test${key}`);
      } finally {
        await remove();
      }
    },
  ));

describe('Modify Request Header', () =>
  runTest(
    ['edge_v2', 'chrome_v3', 'firefox_v2', 'firefox_v3'],
    async browser => {
      const key = String(Math.random()).replace('.', '');

      const { remove } = await saveRule(browser.popup, {
        name: 'test modify request header',
        ruleType: 'modifySendHeader',
        pattern: '^' + testServer,
        matchType: 'regexp',
        isFunction: false,
        enable: true,
        action: {
          name: 'X-Test-Header',
          value: key,
        },
      });

      try {
        const header = await getHeader(browser.browser);

        assert.strictEqual(header['X_TEST_HEADER'], key);
      } finally {
        await remove();
      }
    },
  ));

describe('Modify Request Header with URL Filter', () =>
  runTest(
    ['edge_v2', 'chrome_v3', 'firefox_v2', 'firefox_v3'],
    async browser => {
      const key = String(Math.random()).replace('.', '');

      const { remove } = await saveRule(browser.popup, {
        name: 'test modify request header with url filter',
        ruleType: 'modifySendHeader',
        condition: {
          urlFilter: testServer + '*',
        },
        isFunction: false,
        enable: true,
        action: {
          name: 'X-Test-Header',
          value: key,
        },
      });

      try {
        const header = await getHeader(browser.browser);

        assert.strictEqual(header['X_TEST_HEADER'], key);
      } finally {
        await remove();
      }
    },
  ));

describe('Exclude regex', () =>
  runTest(['edge_v2', 'firefox_v2'], async browser => {
    const key = String(Math.random()).replace('.', '');

    const { remove } = await saveRule(browser.popup, {
      name: 'test exclude regex',
      ruleType: 'modifySendHeader',
      isFunction: false,
      enable: true,
      headers: {
        'x-exclude': key,
      },
      condition: {
        regex: '^' + testServer,
        excludeRegex: 't\\d+',
      },
    });

    try {
      const header2 = await getHeader(browser.browser);
      assert.strictEqual(header2['X_EXCLUDE'], key);
      const header1 = await getHeader(browser.browser, 't123=1');
      assert.strictEqual(header1['X_EXCLUDE'], undefined);
    } finally {
      await remove();
    }
  }));

describe('Disable rule', () =>
  runTest(
    ['edge_v2', 'chrome_v3', 'firefox_v2', 'firefox_v3'],
    async browser => {
      const key = String(Math.random()).replace('.', '');

      const { remove } = await saveRule(browser.popup, {
        name: 'test disable rule',
        ruleType: 'modifySendHeader',
        pattern: '^' + testServer,
        matchType: 'regexp',
        isFunction: false,
        enable: false,
        action: {
          name: 'X-Test-Header',
          value: key,
        },
      });

      const header = await getHeader(browser.browser);

      assert.strictEqual(header['X_TEST_HEADER'], undefined);

      await remove();
    },
  ));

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
        const value = await getPageValue(browser.browser, 'csp.php');

        assert.strictEqual(value, 'Executed');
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
        const value = await getPageValue(
          browser.browser,
          'csp.php?nonce=' + key,
        );

        assert.strictEqual(value, key);
      } finally {
        await remove();
      }
    },
  ));

describe('Disable All', () =>
  runTest(
    ['edge_v2', 'chrome_v3', 'firefox_v2', 'firefox_v3'],
    async browser => {
      const key = String(Math.random()).replace('.', '');

      const { remove } = await saveRule(browser.popup, {
        name: 'test disable all',
        ruleType: 'modifySendHeader',
        pattern: '^' + testServer,
        matchType: 'regexp',
        isFunction: false,
        enable: true,
        action: {
          name: 'X-Test-Disable',
          value: key,
        },
      });

      try {
        await setPref(browser.popup, 'disable-all', true);
        await sleep(100);
        const header1 = await getHeader(browser.browser);
        assert.strictEqual(header1['X_TEST_DISABLE'], undefined);
        await setPref(browser.popup, 'disable-all', false);
        await sleep(100);
        const header2 = await getHeader(browser.browser);
        assert.strictEqual(header2['X_TEST_DISABLE'], key);
      } finally {
        await remove();
      }
    },
  ));

describe('Custom Function', () =>
  runTest(['edge_v2', 'firefox_v2'], async browser => {
    const key = String(Math.random()).replace('.', '');

    const { remove } = await saveRule(browser.popup, {
      name: 'test custom function',
      ruleType: 'modifySendHeader',
      pattern: '^' + testServer,
      matchType: 'regexp',
      isFunction: true,
      enable: true,
      code: `val.push({ "name": "X-Custom-Header", "value": "${key}" })`,
    });

    try {
      const header = await getHeader(browser.browser);

      assert.strictEqual(header['X_CUSTOM_HEADER'], key);
    } finally {
      await remove();
    }
  }));

// 以下用例使用新格式 headerItems；上面用 action / headers 的用例保留，
// 用于覆盖旧规则的兼容升级路径。
describe('Modify Request Header - headerItems', () =>
  runTest(
    ['edge_v2', 'chrome_v3', 'firefox_v2', 'firefox_v3'],
    async browser => {
      const key = String(Math.random()).replace('.', '');

      const { remove } = await saveRule(browser.popup, {
        name: 'test set request header',
        ruleType: 'modifySendHeader',
        condition: {
          urlPrefix: testServer,
        },
        isFunction: false,
        enable: true,
        headerItems: [
          {
            name: 'x-test-header',
            value: key,
            operation: 'set',
          },
        ],
      });

      try {
        const header = await getHeader(browser.browser);

        assert.strictEqual(header['X_TEST_HEADER'], key);
      } finally {
        await remove();
      }
    },
  ));

describe('Remove Request Header - headerItems', () =>
  runTest(
    ['edge_v2', 'chrome_v3', 'firefox_v2', 'firefox_v3'],
    async browser => {
      const before = await getHeader(browser.browser);
      assert.ok(
        before['USER_AGENT'],
        'browser should send user-agent by default',
      );

      const { remove } = await saveRule(browser.popup, {
        name: 'test remove request header',
        ruleType: 'modifySendHeader',
        condition: {
          urlPrefix: testServer,
        },
        isFunction: false,
        enable: true,
        headerItems: [
          {
            name: 'user-agent',
            value: '',
            operation: 'remove',
          },
        ],
      });

      try {
        const after = await getHeader(browser.browser);

        assert.strictEqual(after['USER_AGENT'], undefined);
      } finally {
        await remove();
      }
    },
  ));

describe('Append Request Header - headerItems', () =>
  // 请求头 append 受白名单限制，这里用 accept-language（浏览器默认会带）；
  // PHP 对重复请求头的合并方式随 SAPI 而异，所以只断言追加值出现，
  // “原值保留”的语义由响应头用例覆盖。
  runTest(['chrome_v3', 'firefox_v3'], async browser => {
    const key = String(Math.random()).replace('.', '');

    const before = await getHeader(browser.browser);
    assert.ok(
      before['ACCEPT_LANGUAGE'],
      'browser should send accept-language by default',
    );

    const { remove } = await saveRule(browser.popup, {
      name: 'test append request header',
      ruleType: 'modifySendHeader',
      condition: {
        urlPrefix: testServer,
      },
      isFunction: false,
      enable: true,
      headerItems: [
        {
          name: 'accept-language',
          value: key,
          operation: 'append',
        },
      ],
    });

    try {
      const after = await getHeader(browser.browser);
      const value = after['ACCEPT_LANGUAGE'] || '';

      assert.ok(value.includes(key), 'appended value should be sent');
    } finally {
      await remove();
    }
  }));

describe('Folded header operations - headerItems', () =>
  runTest(
    ['edge_v2', 'chrome_v3', 'firefox_v2', 'firefox_v3'],
    async browser => {
      const key = String(Math.random()).replace('.', '');

      const { remove } = await saveRule(browser.popup, {
        name: 'test folded header operations',
        ruleType: 'modifySendHeader',
        condition: {
          urlPrefix: testServer,
        },
        isFunction: false,
        enable: true,
        headerItems: [
          // 同名头：后一个 set 覆盖前一个
          {
            name: 'x-fold-set',
            value: `${key}-first`,
            operation: 'set',
          },
          {
            name: 'x-fold-set',
            value: `${key}-second`,
            operation: 'set',
          },
          // 同名头：后面的 remove 覆盖前面的 set
          {
            name: 'x-fold-remove',
            value: key,
            operation: 'set',
          },
          {
            name: 'x-fold-remove',
            value: '',
            operation: 'remove',
          },
        ],
      });

      try {
        const header = await getHeader(browser.browser);

        assert.strictEqual(header['X_FOLD_SET'], `${key}-second`);
        assert.strictEqual(header['X_FOLD_REMOVE'], undefined);
      } finally {
        await remove();
      }
    },
  ));
