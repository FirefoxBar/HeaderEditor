import browser from 'webextension-polyfill';
import { type TABLE_NAMES, TABLE_NAMES_ARR } from '@/share/core/constant';
import { normalizeHeaderItems } from '@/share/core/rule-utils';
import * as storage from '@/share/core/storage';
import type { HeaderItem, Rule } from '@/share/core/types';
import { getVirtualKey } from '@/share/core/utils';
import { getDatabase } from './core/db';
import { getAll, updateCache, waitLoad } from './core/rules';

/**
 * 规则数据本身的格式迁移由数据库版本号保证（见 core/db.ts 的 DB_VERSION），
 * `getDatabase()` 一旦 resolve，拿到的必然是最新格式，不参与这里的版本判断。
 *
 * 这里只管 IndexedDB 之外的收尾：
 * - 1：给老规则补 group 默认值
 * - 2：历史上用 save() 重写一遍规则（已由数据库迁移取代）
 * - 3：rule_switch_* 历史迁移成 HeaderItem[]
 */
const VERSION_MARK = 3;

type GroupMap = Record<string, string[]>;

function findGroup(groups: GroupMap, table: TABLE_NAMES, id: number) {
  const key = `${table}-${id}`;
  for (const group in groups) {
    if (groups[group].includes(key)) {
      return group;
    }
  }
  return browser.i18n.getMessage('ungrouped');
}

async function getGroupMap(): Promise<GroupMap> {
  if (typeof localStorage !== 'undefined') {
    const groups = localStorage.getItem('groups');
    if (groups) {
      localStorage.removeItem('groups');
      return JSON.parse(groups);
    }
  }

  const local = storage.getLocal();
  const result = await local.get('groups');
  if (typeof result.groups !== 'undefined') {
    await local.remove('groups');
    return result.groups as GroupMap;
  }

  return {
    [browser.i18n.getMessage('ungrouped')]: [],
  };
}

/** 给没有 group 的老规则补上默认分组，一次事务写完所有表 */
function backfillGroups(db: IDBDatabase, groups: GroupMap): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(TABLE_NAMES_ARR, 'readwrite');
    TABLE_NAMES_ARR.forEach(table => {
      const store = tx.objectStore(table);
      const request = store.openCursor();
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) {
          return;
        }
        const rule = cursor.value as Rule;
        if (typeof rule.group === 'undefined') {
          rule.id = Number(cursor.key);
          rule.group = findGroup(groups, table, rule.id);
          cursor.update(rule);
        }
        cursor.continue();
      };
    });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

/**
 * 旧 rule_switch_* 里可能还存着对象格式的头历史：
 * - 数组：归一化成 HeaderItem[]
 * - 对象：`{ name: value }` → HeaderItem[]
 * - 字符串：重定向历史原样保留；若是更早版本的单头值，用当前规则的头名还原
 */
function upgradeHeaderHistory(
  history: unknown[],
  fallbackName?: string,
): Array<string | HeaderItem[]> {
  return history.map(item => {
    if (Array.isArray(item)) {
      return normalizeHeaderItems(item as Array<Partial<HeaderItem>>);
    }
    if (typeof item === 'string') {
      return fallbackName
        ? normalizeHeaderItems({ [fallbackName]: item })
        : item;
    }
    if (item && typeof item === 'object') {
      return normalizeHeaderItems(item as Record<string, string>);
    }
    return item as HeaderItem[];
  });
}

async function migrateHeaderHistories(): Promise<void> {
  const local = storage.getLocal();
  // 一次读出全部 key，避免每条规则一次 get
  const all = await local.get(null);
  const cache = getAll();
  const updates: Record<string, Array<string | HeaderItem[]>> = {};

  for (const table of TABLE_NAMES_ARR) {
    const rules = cache[table];
    if (!rules) {
      continue;
    }
    for (const rule of rules) {
      const headerItems = rule.headerItems;
      if (!headerItems || headerItems.length === 0) {
        continue;
      }
      const key = `rule_switch_${getVirtualKey(rule)}`;
      const history = all[key];
      if (!Array.isArray(history) || history.length === 0) {
        continue;
      }
      const fallbackName = headerItems.find(x => Boolean(x.name))?.name;
      updates[key] = upgradeHeaderHistory(history, fallbackName);
    }
  }

  if (Object.keys(updates).length > 0) {
    await local.set(updates);
  }
}

/**
 * 注意调用顺序：必须在 initRules() 之后调用。
 * `waitLoad()` 等的是规则缓存加载完成事件，先 initRules 才不会死锁；
 * 反过来，规则相关的数据（格式）已经在 getDatabase() 里迁移完毕，
 * 这里剩下的只有 storage 里的收尾和 UI 用的历史记录。
 */
export async function doUpgrade() {
  if (typeof localStorage !== 'undefined') {
    const downloadHistory = localStorage.getItem('dl_history');
    if (downloadHistory) {
      await storage.getLocal().set({ dl_history: JSON.parse(downloadHistory) });
      localStorage.removeItem('dl_history');
    }
  }

  const currentVersionMark: any = await storage.getLocal().get('version_mark');
  let version = Number(currentVersionMark.version_mark);
  if (Number.isNaN(version)) {
    version = 0;
  }

  if (version >= VERSION_MARK) {
    return;
  }

  if (version < 1) {
    await backfillGroups(await getDatabase(), await getGroupMap());
    // 缓存已经建立，分组写入后需要刷新一次，否则列表里仍是旧分组
    await Promise.all(TABLE_NAMES_ARR.map(table => updateCache(table)));
  }

  // rule_switch_* 只是 UI 用的历史，等规则缓存就绪后再迁
  await waitLoad();
  await migrateHeaderHistories();

  await storage.getLocal().set({
    version_mark: VERSION_MARK,
  });
}
