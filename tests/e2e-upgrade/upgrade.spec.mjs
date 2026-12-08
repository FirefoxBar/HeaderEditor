import assert from 'node:assert';
import { after, before, describe, it } from 'mocha';
import { testServer, waitTestServer } from '../e2e/scripts/utils.mjs';
import {
  createTempDir,
  installRealExtension,
  launch,
  readState,
  removeDir,
  seedLegacyState,
  waitForRequestHeader,
  waitForVersionMark,
  writeFakeExtension,
} from './utils.mjs';

const KEYS = ['edge_v2', 'chrome_v3', 'firefox_v2', 'firefox_v3'];
const HEADER_ACTION = 'X-Upgrade-Action';
const HEADER_HEADERS = 'X-Upgrade-Headers';

const STORAGE_KEYS_TO_COMPARE = [
  'version_mark',
  'rule_switch_sendHeader-1',
  'rule_switch_request-1',
];

function pick(obj, keys) {
  return Object.fromEntries(keys.map(key => [key, obj[key]]));
}

function byId(list, id) {
  const rule = list.find(item => item.id === id);
  assert.ok(rule, `rule ${id} is missing`);
  return rule;
}

/** 旧版本数据库里可能出现的各种格式 */
function legacyRows() {
  return {
    request: [
      {
        id: 1,
        name: 'legacy redirect',
        ruleType: 'redirect',
        type: 'regexp',
        pattern: `^${testServer}legacy-redirect`,
        to: `${testServer}get-query.php?id=legacy`,
        enable: true,
        isFunction: false,
      },
    ],
    sendHeader: [
      {
        id: 1,
        name: 'legacy action',
        ruleType: 'modifySendHeader',
        type: 'regexp',
        pattern: `^${testServer}`,
        action: { name: HEADER_ACTION, value: 'from-action' },
        enable: true,
        isFunction: false,
      },
      {
        id: 2,
        name: 'legacy headers',
        ruleType: 'modifySendHeader',
        matchType: 'all',
        headers: { [HEADER_HEADERS]: 'from-headers' },
        enable: true,
        isFunction: false,
      },
    ],
    receiveHeader: [
      {
        id: 1,
        name: 'legacy response header match',
        ruleType: 'modifyReceiveHeader',
        condition: {
          all: true,
          responseHeaders: [{ header: 'X-Mixed-Case' }],
        },
        headers: { 'X-Upgrade-Recv': 'from-recv' },
        enable: true,
        isFunction: false,
      },
      // 故意造一条迁移会抛错的规则，验证单条失败不会让整个版本事务 abort。
      // condition 必须窄：它在 DNR 下不会抛错，会带着默认的 upgradeScheme action 进缓存，
      // 写成 all 的话会把测试服务器的所有 http 请求升级成 https。
      {
        id: 2,
        name: 'broken rule',
        ruleType: 'modifyReceiveHeader',
        condition: {
          regex: `^${testServer}broken-rule-never-requested`,
          responseHeaders: { header: 'X-Broken' },
        },
        enable: true,
        isFunction: false,
      },
    ],
  };
}

function legacyStorage() {
  return {
    groups: { 'Legacy Group': ['sendHeader-1', 'sendHeader-2'] },
    'rule_switch_sendHeader-1': [
      { [HEADER_ACTION]: 'history-object' },
      'history-string',
      [{ name: 'X-Upgrade-Item', value: 'history-array' }],
    ],
    'rule_switch_request-1': [`${testServer}get-query.php?id=history`],
  };
}

describe('upgrade', () => {
  before(async function () {
    this.timeout(30000);
    await waitTestServer();
  });

  for (const key of KEYS) {
    describe(key, () => {
      let extDir;
      let profileDir;
      let client;
      let state;

      before(() => {
        extDir = createTempDir(`he-upgrade-ext-${key}-`);
        profileDir = createTempDir(`he-upgrade-profile-${key}-`);
      });

      after(async () => {
        if (client) {
          await client.browser.close().catch(() => {});
        }
        removeDir(extDir);
        removeDir(profileDir);
      });

      it('migrates legacy indexeddb and storage on next launch', async function () {
        this.timeout(180000);

        // 第一次启动：加载假扩展，把库和 storage 写成旧版本状态
        writeFakeExtension(extDir, key);
        const first = await launch(key, {
          pathToExtension: extDir,
          userDataDir: profileDir,
          page: 'seed.html',
        });
        try {
          await seedLegacyState(first.page, {
            dbVersion: 4,
            rows: legacyRows(),
            storage: legacyStorage(),
          });
        } finally {
          await first.browser.close();
        }

        // 第二次启动：同一个目录换成真实产物，background 初始化时升级真实发生
        installRealExtension(extDir, key);
        client = await launch(key, {
          pathToExtension: extDir,
          userDataDir: profileDir,
        });
        await waitForVersionMark(client.page, 3);
        state = await readState(client.page);
        const ungrouped = await client.page.evaluate(() =>
          browser.i18n.getMessage('ungrouped'),
        );

        // --- idx upgrade：规则格式 ---
        const sendAction = byId(state.rules.sendHeader, 1);
        assert.deepStrictEqual(sendAction.headerItems, [
          { name: 'x-upgrade-action', value: 'from-action', operation: 'set' },
        ]);
        assert.strictEqual(sendAction.condition.regex, `^${testServer}`);
        for (const removed of [
          'type',
          'matchType',
          'pattern',
          'action',
          'headers',
        ]) {
          assert.ok(!(removed in sendAction), `${removed} should be removed`);
        }

        const sendHeaders = byId(state.rules.sendHeader, 2);
        assert.deepStrictEqual(sendHeaders.headerItems, [
          {
            name: 'x-upgrade-headers',
            value: 'from-headers',
            operation: 'set',
          },
        ]);
        assert.strictEqual(sendHeaders.condition.all, true);

        const recv = byId(state.rules.receiveHeader, 1);
        assert.deepStrictEqual(recv.headerItems, [
          { name: 'x-upgrade-recv', value: 'from-recv', operation: 'set' },
        ]);
        assert.deepStrictEqual(recv.condition.responseHeaders, [
          { header: 'x-mixed-case' },
        ]);

        // 迁移失败的规则格式保持原样（只会被补上分组），其它规则不受影响
        assert.deepStrictEqual(byId(state.rules.receiveHeader, 2), {
          ...legacyRows().receiveHeader[1],
          group: ungrouped,
        });

        const redirect = byId(state.rules.request, 1);
        assert.strictEqual(
          redirect.condition.regex,
          `^${testServer}legacy-redirect`,
        );
        assert.strictEqual(redirect.to, `${testServer}get-query.php?id=legacy`);

        // --- upgrade：分组回填 ---
        assert.strictEqual(sendAction.group, 'Legacy Group');
        assert.strictEqual(sendHeaders.group, 'Legacy Group');
        assert.strictEqual(recv.group, ungrouped);
        assert.strictEqual(redirect.group, ungrouped);

        // --- upgrade：storage 收尾 ---
        assert.strictEqual(state.storage.version_mark, 3);
        assert.ok(!('groups' in state.storage), 'groups should be removed');
        assert.deepStrictEqual(state.storage['rule_switch_sendHeader-1'], [
          [
            {
              name: 'x-upgrade-action',
              value: 'history-object',
              operation: 'set',
            },
          ],
          [
            {
              name: 'x-upgrade-action',
              value: 'history-string',
              operation: 'set',
            },
          ],
          [
            {
              name: 'x-upgrade-item',
              value: 'history-array',
              operation: 'set',
            },
          ],
        ]);
        // 重定向规则没有 headerItems，历史原样保留
        assert.deepStrictEqual(state.storage['rule_switch_request-1'], [
          `${testServer}get-query.php?id=history`,
        ]);
        assert.deepStrictEqual(state.localStorage, {});

        // --- 升级后的规则真实生效 ---
        const header = await waitForRequestHeader(
          client.browser,
          'X_UPGRADE_ACTION',
          'from-action',
        );
        assert.strictEqual(header.X_UPGRADE_HEADERS, 'from-headers');
      });

      // 依赖上一个用例留下的 profile 与 state
      it('changes nothing on the next launch', async function () {
        this.timeout(180000);
        await client.browser.close();
        client = await launch(key, {
          pathToExtension: extDir,
          userDataDir: profileDir,
        });
        await waitForVersionMark(client.page, 3);

        const next = await readState(client.page);
        assert.deepStrictEqual(next.rules, state.rules);
        assert.deepStrictEqual(
          pick(next.storage, STORAGE_KEYS_TO_COMPARE),
          pick(state.storage, STORAGE_KEYS_TO_COMPARE),
        );
      });
    });
  }

  // localStorage 分支只有 background page 才有，service worker 里 localStorage 是 undefined
  describe('firefox_v2 localStorage', () => {
    let extDir;
    let profileDir;
    let client;

    before(() => {
      extDir = createTempDir('he-upgrade-ext-firefox_v2-ls-');
      profileDir = createTempDir('he-upgrade-profile-firefox_v2-ls-');
    });

    after(async () => {
      if (client) {
        await client.browser.close().catch(() => {});
      }
      removeDir(extDir);
      removeDir(profileDir);
    });

    it('migrates groups and dl_history from localStorage', async function () {
      this.timeout(180000);

      writeFakeExtension(extDir, 'firefox_v2');
      const first = await launch('firefox_v2', {
        pathToExtension: extDir,
        userDataDir: profileDir,
        page: 'seed.html',
      });
      try {
        await seedLegacyState(first.page, {
          dbVersion: 4,
          rows: {
            sendHeader: [
              {
                id: 1,
                name: 'legacy localStorage group',
                ruleType: 'modifySendHeader',
                matchType: 'all',
                headers: { 'X-Upgrade-Ls': 'from-ls' },
                enable: true,
                isFunction: false,
              },
            ],
          },
          localStorage: {
            groups: { 'LS Group': ['sendHeader-1'] },
            dl_history: [{ id: 'dl-1', name: 'file.zip' }],
          },
        });
      } finally {
        await first.browser.close();
      }

      installRealExtension(extDir, 'firefox_v2');
      client = await launch('firefox_v2', {
        pathToExtension: extDir,
        userDataDir: profileDir,
      });
      await waitForVersionMark(client.page, 3);
      const state = await readState(client.page);

      assert.strictEqual(byId(state.rules.sendHeader, 1).group, 'LS Group');
      assert.ok(!('groups' in state.storage), 'groups should be removed');
      assert.deepStrictEqual(state.storage.dl_history, [
        { id: 'dl-1', name: 'file.zip' },
      ]);
      assert.deepStrictEqual(state.localStorage, {});
    });
  });
});
