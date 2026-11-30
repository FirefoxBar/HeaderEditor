import type { DeclarativeNetRequest } from 'webextension-polyfill/namespaces/declarativeNetRequest';
import type { PrefValue } from './types';

export const RULE_CANCEL_MARK = '_header_editor_cancel_';
export const RULE_REMOVE_MARK = '_header_editor_remove_';

export enum TABLE_NAMES {
  request = 'request',
  sendHeader = 'sendHeader',
  receiveHeader = 'receiveHeader',
  receiveBody = 'receiveBody',
}

export const TABLE_NAMES_ARR = Object.values(TABLE_NAMES);

export const VIRTUAL_KEY = '_v_key';

export enum RULE_TYPE {
  CANCEL = 'cancel',
  REDIRECT = 'redirect',
  REDIRECT_AT_RESPONSE = 'redirectAtResponse',
  MODIFY_SEND_HEADER = 'modifySendHeader',
  MODIFY_RECV_HEADER = 'modifyReceiveHeader',
  MODIFY_RECV_BODY = 'modifyReceiveBody',
}

export enum RULE_MATCH_TYPE {
  ALL = 'all',
  REGEXP = 'regexp',
  PREFIX = 'prefix',
  DOMAIN = 'domain',
  URL = 'url',
  // new
  METHOD = 'method',
  RESOURCE_TYPE = 'resourceType',
  // URL filter
  URL_FILTER = 'urlFilter',
  // response headers
  RESPONSE_HEADERS = 'responseHeaders',
}

export const defaultPrefValue: PrefValue = {
  'disable-all': false,
  'manage-collapse-group': true,
  'rule-sort': 'id-asc',
  'exclude-he': true,
  'show-common-header': true,
  'include-headers': false,
  'modify-body': false,
  'is-debug': false,
  'dark-mode': 'auto',
  'rule-switch': true,
  'rule-history': true,
  'popup-show-rules': 'common',
  'show-quick-preview': ['popup', 'manage'],
  'popup-height': 460,
  'popup-width': 380,
  'popup-rule-actions': ['edit', 'edit-on-options', 'quick-switch'],
};

export enum APIs {
  HEALTH_CHECK = 'check',
  OPEN_URL = 'open_url',
  GET_RULES = 'get_rules',
  SAVE_RULE = 'save_rule',
  DELETE_RULE = 'del_rule',
  UPDATE_CACHE = 'update_cache',
  SET_PREFS = 'set_pref',
  ON_EVENT = 'event',
  ON_DRIVE_LOGIN = 'on_drive_login',
}

export enum IS_MATCH {
  MATCH,
  EXCLUDE,
  NOT_MATCH,
}

export enum EVENTs {
  RULE_UPDATE = 'rule_update',
  RULE_DELETE = 'rule_delete',
}

// @see https://developer.chrome.com/docs/extensions/reference/api/declarativeNetRequest#header_modification
// @see https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/declarativeNetRequest/ModifyHeaderInfo#header_limits
export const ALLOW_APPEND_REQUEST_HEADERS = [
  'accept',
  'accept-encoding',
  'accept-language',
  'access-control-request-headers',
  'cache-control',
  'connection',
  'content-language',
  'cookie',
  'forwarded',
  'if-match',
  'if-none-match',
  'keep-alive',
  'range',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'user-agent',
  'via',
  'want-digest',
  'x-forwarded-for',
];

export const ALL_RESOURCE_TYPES: DeclarativeNetRequest.ResourceType[] = (() => {
  const baseList: DeclarativeNetRequest.ResourceType[] = [
    'main_frame',
    'sub_frame',
    'stylesheet',
    'script',
    'image',
    'font',
    'object',
    'xmlhttprequest',
    'ping',
    'csp_report',
    'media',
    'websocket',
    'other',
  ];
  if (
    typeof chrome === 'object' &&
    typeof chrome.declarativeNetRequest === 'object'
  ) {
    for (const it of Object.values(
      chrome.declarativeNetRequest.ResourceType,
    ) as any[]) {
      if (it === 'imageset') {
        continue;
      }
      if (!baseList.includes(it)) {
        baseList.push(it);
      }
    }
  }
  return baseList;
})();
