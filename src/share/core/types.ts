import type { RE2JS } from 're2js';
import type { DeclarativeNetRequest } from 'webextension-polyfill/namespaces/declarativeNetRequest';
import type { RULE_MATCH_TYPE, RULE_TYPE, VIRTUAL_KEY } from './constant';
import type { CompiledCondition, HeaderPair } from './header-matcher';

export interface RuleFilterOptions {
  enable?: boolean;
  url?: string;
  id?: number | number[];
  name?: string;
  runner?: 'web_request' | 'dnr';
  group?: string;
  type?: RULE_TYPE;
  method?: string; // request method, lowercase
  resourceType?: DeclarativeNetRequest.ResourceType;
  responseHeaders?: Array<HeaderPair>;
}

/** @deprecated */
export interface RULE_ACTION_OBJ {
  name: string;
  value: string;
}

export type RULE_ACTION = 'cancel' | RULE_ACTION_OBJ;

export interface HeaderMatchInfo {
  header: string;
  values?: string[];
  excludedValues?: string[];
}

export type HeaderOperation = 'set' | 'append' | 'remove';

export interface HeaderItem {
  name: string;
  value: string;
  operation: HeaderOperation;
}

export interface BasicRule {
  forceRunner?: 'auto' | 'web_request' | 'dnr';
  enable: boolean;
  name: string;
  ruleType: RULE_TYPE;
  /** @deprecated */
  matchType?: RULE_MATCH_TYPE;
  /** @deprecated */
  pattern?: string;
  /** @deprecated */
  exclude?: string;
  isFunction: boolean;
  code: string;
  group: string;
  encoding?: string;
  to?: string;
  condition?: Partial<{
    all: boolean;
    url: string;
    urlPrefix: string;
    method: string[];
    domain: string[];
    excludeDomain: string[];
    urlFilter: string;
    regex: string;
    /**
     * 是否忽略大小写，仅作用于 regex 与 urlFilter。
     * 默认 true，对应 DNR 的 isUrlFilterCaseSensitive 默认值 false。
     */
    ignoreCase?: boolean;
    excludeRegex: string;
    excludeMethod: string[];
    resourceTypes: DeclarativeNetRequest.ResourceType[];
    excludeResourceTypes: DeclarativeNetRequest.ResourceType[];
    // response headers
    responseHeaders?: HeaderMatchInfo[];
    excludeResponseHeaders?: HeaderMatchInfo[];
  }>;
  headerItems?: HeaderItem[];
  body?: {
    stage?: 'Request' | 'Response';
    type?: 'text' | 'file';
    fileName?: string;
    value: string;
  };
}

export function isBasicRule(obj: any): obj is BasicRule {
  return !obj.id && !!obj.ruleType;
}

export interface Rule extends BasicRule {
  id: number;
}

export interface RuleWithVirtualKey extends Rule {
  [VIRTUAL_KEY]: string;
}

export interface ImportRule extends Rule {
  importAction: number;
  importOldId: number;
}
export interface CompiledHeaderMatcher {
  exact: Set<string>; // 字符串值：O(1) 命中
  regex: RegExp[]; // 正则：去掉 g/y，保证可重复调用
  empty: boolean; // 该侧是否为空（决定“存在即匹配”等语义）
}
export interface InitdRule extends Rule {
  _runner: 'web_request' | 'dnr';
  _reg: RegExp;
  _exclude?: RegExp;
  _func: (val: any, detail: any, util: any) => any;
  _re2?: RE2JS;
  _filter_reg?: RegExp;
  _response_headers_filter?: CompiledCondition;
}

/** 组内规则的排序方式 */
export type RuleSortOrder = 'id-asc' | 'id-desc' | 'name-asc' | 'name-desc';

export interface PrefValue {
  'disable-all': boolean;
  'manage-collapse-group': boolean; // Collapse groups
  'rule-sort': RuleSortOrder; // Order of rules inside a group
  'exclude-he': boolean; // rules take no effect on HE or not
  'show-common-header': boolean;
  'include-headers': boolean; // Include headers in custom function
  'modify-body': boolean; // Enable modify received body feature
  'is-debug': boolean;
  'dark-mode': 'auto' | 'on' | 'off';
  'rule-switch': boolean; // Enable rule quick switch
  'rule-history': boolean; // Auto save rule history into quick switch
  'popup-show-rules': 'all' | 'common'; // Which rules to show in popup panel
  'show-quick-preview': Array<'popup' | 'manage'>;
  'popup-width'?: number;
  'popup-height'?: number;
  'popup-rule-actions': Array<
    'edit' | 'edit-on-options' | 'quick-switch' | 'clone' | 'delete'
  >;
}
