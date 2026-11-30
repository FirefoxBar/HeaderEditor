import assert from 'node:assert';
import { RULE_REMOVE_MARK, RULE_TYPE } from '@/share/core/constant';
import {
  getInvalidAppendHeaders,
  isAppendHeaderAllowed,
  normalizeHeaderItems,
  upgradeRuleFormat,
} from '@/share/core/rule-utils';

describe('rule-utils', () => {
  describe('normalizeHeaderItems', () => {
    it('converts an old headers object into headerItems', () => {
      assert.deepStrictEqual(normalizeHeaderItems({ 'X-A': '1' }), [
        { name: 'x-a', value: '1', operation: 'set' },
      ]);
    });

    it('converts the remove mark into a remove operation', () => {
      assert.deepStrictEqual(
        normalizeHeaderItems({ 'X-A': RULE_REMOVE_MARK }),
        [{ name: 'x-a', value: '', operation: 'remove' }],
      );
    });

    it('keeps existing operations and defaults to set', () => {
      assert.deepStrictEqual(
        normalizeHeaderItems([
          { name: 'Accept', value: 'a', operation: 'append' },
          { name: 'X-B', value: 'b' },
        ]),
        [
          { name: 'accept', value: 'a', operation: 'append' },
          { name: 'x-b', value: 'b', operation: 'set' },
        ],
      );
    });

    it('clears the value of remove items and stringifies values', () => {
      assert.deepStrictEqual(
        normalizeHeaderItems([
          { name: 'X-A', value: 'ignored', operation: 'remove' },
          { name: 'X-B', value: 123 },
        ]),
        [
          { name: 'x-a', value: '', operation: 'remove' },
          { name: 'x-b', value: '123', operation: 'set' },
        ],
      );
    });

    it('drops items without a usable name', () => {
      assert.deepStrictEqual(
        normalizeHeaderItems([{ name: '', value: '1' }, { value: '2' }]),
        [],
      );
    });

    it('accepts an empty input', () => {
      assert.deepStrictEqual(normalizeHeaderItems({}), []);
      assert.deepStrictEqual(normalizeHeaderItems([]), []);
    });
  });

  describe('upgradeRuleFormat', () => {
    it('migrates an old headers object and removes deprecated fields', () => {
      const rule = upgradeRuleFormat({
        enable: true,
        name: 'test',
        ruleType: RULE_TYPE.MODIFY_SEND_HEADER,
        isFunction: false,
        code: '',
        group: 'default',
        headers: { 'X-A': '1', 'X-B': RULE_REMOVE_MARK },
      });
      assert.strictEqual(rule.headers, undefined);
      assert.strictEqual(rule.action, undefined);
      assert.deepStrictEqual(rule.headerItems, [
        { name: 'x-a', value: '1', operation: 'set' },
        { name: 'x-b', value: '', operation: 'remove' },
      ]);
    });

    it('migrates the old single action object', () => {
      const rule = upgradeRuleFormat({
        enable: true,
        name: 'test',
        ruleType: RULE_TYPE.MODIFY_SEND_HEADER,
        isFunction: false,
        code: '',
        group: 'default',
        action: { name: 'X-A', value: '1' },
      });
      assert.strictEqual(rule.action, undefined);
      assert.deepStrictEqual(rule.headerItems, [
        { name: 'x-a', value: '1', operation: 'set' },
      ]);
    });

    it('keeps headerItems when already in the new format', () => {
      const rule = upgradeRuleFormat({
        enable: true,
        name: 'test',
        ruleType: RULE_TYPE.MODIFY_SEND_HEADER,
        isFunction: false,
        code: '',
        group: 'default',
        headerItems: [{ name: 'X-A', value: '1', operation: 'append' }],
      });
      assert.deepStrictEqual(rule.headerItems, [
        { name: 'x-a', value: '1', operation: 'append' },
      ]);
    });

    it('converts the legacy matchType/pattern/exclude into condition', () => {
      const rule = upgradeRuleFormat({
        enable: true,
        name: 'test',
        ruleType: RULE_TYPE.REDIRECT,
        isFunction: false,
        code: '',
        group: 'default',
        type: 'domain',
        pattern: 'example.com',
        exclude: '/private',
      });
      assert.strictEqual(rule.matchType, undefined);
      assert.strictEqual(rule.pattern, undefined);
      assert.strictEqual(rule.exclude, undefined);
      assert.deepStrictEqual(rule.condition, {
        domain: ['example.com'],
        excludeRegex: '/private',
      });
    });

    it('fills default enable / isFunction', () => {
      const rule = upgradeRuleFormat({ name: 'test' });
      assert.strictEqual(rule.enable, true);
      assert.strictEqual(rule.isFunction, false);
    });

    it('lowercases matched response header names', () => {
      const rule = upgradeRuleFormat({
        name: 'test',
        condition: {
          responseHeaders: [{ header: 'Content-Type', values: ['a'] }],
          excludeResponseHeaders: [{ header: 'X-Foo' }],
        },
      });
      assert.deepStrictEqual(rule.condition.responseHeaders, [
        { header: 'content-type', values: ['a'] },
      ]);
      assert.deepStrictEqual(rule.condition.excludeResponseHeaders, [
        { header: 'x-foo' },
      ]);
    });

    it('is idempotent', () => {
      const once = upgradeRuleFormat({
        name: 'test',
        ruleType: RULE_TYPE.MODIFY_RECV_HEADER,
        headers: { 'X-A': '1' },
      });
      const twice = upgradeRuleFormat(JSON.parse(JSON.stringify(once)));
      assert.deepStrictEqual(twice, once);
    });
  });

  describe('isAppendHeaderAllowed', () => {
    it('only restricts request headers', () => {
      assert.strictEqual(
        isAppendHeaderAllowed(RULE_TYPE.MODIFY_SEND_HEADER, 'X-Custom'),
        false,
      );
      assert.strictEqual(
        isAppendHeaderAllowed(RULE_TYPE.MODIFY_SEND_HEADER, 'user-agent'),
        true,
      );
      assert.strictEqual(
        isAppendHeaderAllowed(RULE_TYPE.MODIFY_RECV_HEADER, 'X-Custom'),
        true,
      );
    });

    it('matches the header name case-insensitively', () => {
      assert.strictEqual(
        isAppendHeaderAllowed(RULE_TYPE.MODIFY_SEND_HEADER, 'User-Agent'),
        true,
      );
    });
  });

  describe('getInvalidAppendHeaders', () => {
    const base = {
      ruleType: RULE_TYPE.MODIFY_SEND_HEADER,
    };

    it('returns the request headers that cannot be appended', () => {
      const invalid = getInvalidAppendHeaders({
        ...base,
        headerItems: [
          { name: 'x-custom', value: '1', operation: 'append' },
          { name: 'user-agent', value: '2', operation: 'append' },
          { name: 'x-other', value: '3', operation: 'set' },
        ],
      });
      assert.deepStrictEqual(invalid, ['x-custom']);
    });

    it('returns nothing for response rules', () => {
      const invalid = getInvalidAppendHeaders({
        ruleType: RULE_TYPE.MODIFY_RECV_HEADER,
        headerItems: [{ name: 'x-custom', value: '1', operation: 'append' }],
      });
      assert.deepStrictEqual(invalid, []);
    });

    it('returns nothing when rule has no headerItems', () => {
      assert.deepStrictEqual(getInvalidAppendHeaders(base), []);
    });
  });
});
