import browser from 'webextension-polyfill';
import type { DeclarativeNetRequest } from 'webextension-polyfill/namespaces/declarativeNetRequest';
import { t } from '@/share/core/browser';
import {
  ALL_RESOURCE_TYPES,
  RULE_MATCH_TYPE,
  RULE_TYPE,
  TABLE_NAMES,
} from '@/share/core/constant';
import emitter from '@/share/core/emitter';
import { foldHeaderItems } from '@/share/core/header-plan';
import logger from '@/share/core/logger';
import { prefs } from '@/share/core/prefs';
import {
  detectRunner,
  isIgnoreCase,
  isSupportHeaderMatch,
} from '@/share/core/rule-utils';
import SessionMessage from '@/share/core/session-message';
import type { HeaderItem, InitdRule, Rule } from '@/share/core/types';
import {
  getTableName,
  isModifyHeaderRule,
  isRedirectRule,
  isValidArray,
} from '@/share/core/utils';
import { getAll, waitLoad } from '../core/rules';

type DNRRule = DeclarativeNetRequest.Rule;

function hasImageSet() {
  try {
    return 'IMAGESET' in chrome.declarativeNetRequest.ResourceType;
  } catch (_) {
    return false;
  }
}

/**
 * 修改头的规则没有 headerItems 时没有任何可执行的动作。
 *
 * 这种规则不能生成 DNR 规则：createDNR 的 action 默认是 upgradeScheme，
 * 没被覆盖的话会把规则匹配到的 http 请求全部升级成 https。
 */
function canCreateDNR(rule: Rule) {
  return !isModifyHeaderRule(rule.ruleType) || isValidArray(rule.headerItems);
}

function createDNR(rule: Rule, id: number) {
  const res: DNRRule = {
    id,
    action: {
      type: 'upgradeScheme',
    },
    condition: {
      // All resource types
      resourceTypes: ALL_RESOURCE_TYPES,
    },
  };

  let isRegex = false;
  // DNR 的 isUrlFilterCaseSensitive 同时作用于 urlFilter 与 regexFilter，
  // 该字段默认 false（忽略大小写），显式写出可避免不同浏览器版本的默认值差异。
  const caseSensitive = !isIgnoreCase(rule);
  if (rule.condition) {
    const {
      all,
      url,
      urlPrefix,
      domain,
      excludeDomain,
      regex,
      resourceTypes,
      excludeResourceTypes,
      excludeMethod,
      method,
      urlFilter,
      responseHeaders,
      excludeResponseHeaders,
    } = rule.condition;
    if (isValidArray(domain)) {
      res.condition.requestDomains = domain;
    }
    // 只能指定 urlFilter 或 regexFilter 中的一项。
    if (urlFilter) {
      res.condition.urlFilter = urlFilter;
      res.condition.isUrlFilterCaseSensitive = caseSensitive;
    } else if (regex) {
      res.condition.regexFilter = regex;
      res.condition.isUrlFilterCaseSensitive = caseSensitive;
      isRegex = true;
    } else if (all) {
      res.condition.urlFilter = '*';
    } else if (url) {
      res.condition.urlFilter = url;
    } else if (urlPrefix) {
      res.condition.urlFilter = `${urlPrefix}*`;
    }
    if (isValidArray(excludeDomain)) {
      res.condition.excludedRequestDomains = excludeDomain;
    }
    // 应仅指定 requestMethods 和 excludedRequestMethods 中的一项
    if (isValidArray(method)) {
      res.condition.requestMethods = method;
    }
    if (isValidArray(excludeMethod)) {
      delete res.condition.requestMethods;
      res.condition.excludedRequestMethods = excludeMethod;
    }
    // 应仅指定 resourceTypes 和 excludedResourceTypes 中的一项
    if (isValidArray(resourceTypes)) {
      res.condition.resourceTypes = [...resourceTypes];
      if (hasImageSet() && resourceTypes.includes('image')) {
        res.condition.resourceTypes.push('imageset');
      }
    }
    if (isValidArray(excludeResourceTypes)) {
      delete res.condition.resourceTypes;
      res.condition.excludedResourceTypes = [...excludeResourceTypes];
      if (hasImageSet() && excludeResourceTypes.includes('image')) {
        res.condition.excludedResourceTypes.push('imageset');
      }
    }
    if (isSupportHeaderMatch()) {
      // responseHeaders and excludeResponseHeaders
      if (isValidArray(responseHeaders)) {
        (res.condition as any).responseHeaders = responseHeaders;
      }
      if (isValidArray(excludeResponseHeaders)) {
        (res.condition as any).excludedResponseHeaders = excludeResponseHeaders;
      }
    }
  } else {
    // match condition
    switch (rule.matchType) {
      case RULE_MATCH_TYPE.DOMAIN:
        if (rule.pattern) {
          res.condition.requestDomains = [rule.pattern];
        }
        break;
      case RULE_MATCH_TYPE.URL:
        res.condition.urlFilter = rule.pattern;
        break;
      case RULE_MATCH_TYPE.ALL:
        res.condition.urlFilter = '*';
        break;
      case RULE_MATCH_TYPE.PREFIX:
        res.condition.urlFilter = `${rule.pattern}*`;
        break;
      case RULE_MATCH_TYPE.REGEXP:
        isRegex = true;
        res.condition.regexFilter = rule.pattern;
        res.condition.isUrlFilterCaseSensitive = caseSensitive;
        break;
      default:
        break;
    }
  }

  if (rule.ruleType === RULE_TYPE.CANCEL) {
    res.action.type = 'block';
  }
  if (isRedirectRule(rule.ruleType)) {
    res.action.type = 'redirect';
    if (isRegex) {
      res.action.redirect = {
        regexSubstitution: String(rule.to).replace(/\$(\d+)/g, '\\$1'),
      };
    } else {
      res.action.redirect = {
        url: rule.to,
      };
    }
  }

  const createHeaderItem = (
    item: HeaderItem,
  ): DeclarativeNetRequest.RuleActionResponseHeadersItemType => {
    const header = item.name.toLowerCase();
    if (item.operation === 'remove') {
      return {
        header,
        operation: 'remove',
      };
    }
    return {
      header,
      operation: item.operation === 'append' ? 'append' : 'set',
      value: item.value,
    };
  };

  if (isModifyHeaderRule(rule.ruleType) && isValidArray(rule.headerItems)) {
    res.action.type = 'modifyHeaders';
    const key =
      rule.ruleType === RULE_TYPE.MODIFY_SEND_HEADER
        ? 'requestHeaders'
        : 'responseHeaders';
    // append 的合法性已在保存时校验，运行器不再二次检查
    // DNR 不保证同一规则内多个同名头的操作顺序，先折叠成确定语义
    const headers = foldHeaderItems(rule.headerItems)
      .filter(item => Boolean(item.name))
      .map(createHeaderItem);
    if (headers.length > 0) {
      res.action[key] = headers;
    }
  }

  if (IS_DEV) {
    console.log('create dnr rule', rule, res);
  }

  return res;
}

const ruleIdStart = {
  [TABLE_NAMES.request]: 0,
  [TABLE_NAMES.sendHeader]: 100000,
  [TABLE_NAMES.receiveHeader]: 200000,
  [TABLE_NAMES.receiveBody]: 300000,
};
function getRuleId(id: number, table?: TABLE_NAMES, ruleType?: RULE_TYPE) {
  const t = table || getTableName(ruleType || RULE_TYPE.REDIRECT);
  return Number(id) + ruleIdStart[t];
}

class DNRRequestHandler {
  private disableAll = false;
  private pending: Array<() => Promise<void>> = [];
  private running = false;

  private async runQueue() {
    if (this.running) return; // 已在跑，排队即可
    this.running = true;
    while (this.pending.length) {
      const fn = this.pending.shift();
      if (!fn) {
        this.running = false;
        return;
      }
      try {
        await fn();
      } catch (err) {
        console.error(err);
      }
    }
    this.running = false;
  }
  private pushQueue(fn: () => Promise<void>) {
    this.pending.push(fn);
    this.runQueue();
  }

  constructor() {
    this.loadPrefs();
    this.initHook();
    this.pushQueue(() => this.initRules());
  }

  private setDisableAll(to: boolean) {
    if (this.disableAll === to) {
      return;
    }
    logger.debug('[dnr-handler] disableAll', () => [to]);
    this.disableAll = to;
    if (IS_DEV) {
      console.log('[dnr-handler] disableAll', () => [to]);
    }
    if (to) {
      // disable all
      this.pushQueue(() => this.clearRules());
    } else {
      // enable all
      this.pushQueue(() => this.initRules());
    }
  }

  private async clearRules() {
    const current = await browser.declarativeNetRequest.getSessionRules();
    await browser.declarativeNetRequest.updateSessionRules({
      removeRuleIds: current.map(x => x.id),
    });
  }

  private async initRules() {
    if (this.disableAll) {
      return;
    }

    await waitLoad();

    const v = Object.values(getAll());

    // if service worker restart, get exists rules
    const current = new Set(
      (await browser.declarativeNetRequest.getSessionRules()).map(x => x.id),
    );
    const allRules = v.flat() as InitdRule[];
    const addOriginalRules: Rule[] = [];
    const addRules: DNRRule[] = [];
    const toRemove: number[] = [];
    allRules.forEach(rule => {
      // 注意：session rule 的 id 带表偏移，删除时也必须用带偏移的 id
      const ruleId = getRuleId(rule.id, undefined, rule.ruleType);
      if (rule._runner !== 'dnr' || !canCreateDNR(rule)) {
        // 规则不走 DNR（改用 web_request，或没有可执行的动作），可能还残留着 DNR 规则
        if (current.has(ruleId)) {
          toRemove.push(ruleId);
        }
        return;
      }
      if (current.has(ruleId)) {
        if (!rule.enable) {
          toRemove.push(ruleId);
          return;
        }
        // rule exists
        return;
      }
      if (!rule.enable) {
        return;
      }
      addOriginalRules.push(rule);
      addRules.push(createDNR(rule, ruleId));
    });
    if (this.disableAll) {
      return;
    }
    if (IS_DEV) {
      console.log('init dnr rules', addRules, this.disableAll);
    }
    const finalTasks: Promise<void>[] = [];
    if (isValidArray(toRemove)) {
      finalTasks.push(
        browser.declarativeNetRequest.updateSessionRules({
          removeRuleIds: toRemove,
        }),
      );
    }
    if (isValidArray(addRules)) {
      finalTasks.push(this.addRules(addRules, addOriginalRules));
    }
    await Promise.all(finalTasks);
  }

  private initHook() {
    emitter.on(emitter.INNER_RULE_REMOVE, ({ table, id }) => {
      const old = getRuleId(id, table);
      browser.declarativeNetRequest.updateSessionRules({
        removeRuleIds: [old],
      });
    });

    emitter.on(
      emitter.INNER_RULE_UPDATE,
      async ({ from, target }: { from: Rule; target: Rule }) => {
        if (this.disableAll) {
          return;
        }
        logger.debug('[dnr-handler] rules update', () => [from, target]);
        if (from) {
          const old = getRuleId(from.id, undefined, from.ruleType);
          await browser.declarativeNetRequest.updateSessionRules({
            removeRuleIds: [old],
          });
        }
        // detect new rule is DNR or not
        if (
          detectRunner(target) === 'dnr' &&
          target.enable &&
          canCreateDNR(target)
        ) {
          this.addRule(
            createDNR(target, getRuleId(target.id, undefined, target.ruleType)),
            target,
          );
        }
      },
    );
  }

  private loadPrefs() {
    emitter.on(emitter.EVENT_PREFS_UPDATE, (key: string, val: any) => {
      switch (key) {
        case 'disable-all':
          this.setDisableAll(Boolean(val));
          break;
        default:
          break;
      }
    });

    prefs.ready(() => {
      this.setDisableAll(Boolean(prefs.get('disable-all')));
    });
  }

  private async addRule(rule: DNRRule, originalRule: Rule) {
    try {
      await browser.declarativeNetRequest.updateSessionRules({
        addRules: [rule],
      });
    } catch (e) {
      console.error('Add DNR rule failed', e, rule, originalRule);
      SessionMessage.add({
        type: 'warning',
        title: t('init_rule_failed'),
        content: `Rule: [${originalRule.id}] ${originalRule.name}\nError: ${(e as Error).message}`,
        more: `Rule: ${JSON.stringify(originalRule)}\nDNR Rule: ${JSON.stringify(rule)}`,
      });
    }
  }

  private async addRules(rules: DNRRule[], originalRules: Rule[]) {
    if (rules.length === 0) {
      return;
    }
    if (rules.length === 1) {
      await this.addRule(rules[0], originalRules[0]);
      return;
    }
    try {
      await browser.declarativeNetRequest.updateSessionRules({
        addRules: rules,
      });
    } catch (_) {
      await Promise.all(
        rules.map((rule, idx) => this.addRule(rule, originalRules[idx])),
      );
    }
  }
}

export const createDNRHandler = () => new DNRRequestHandler();
