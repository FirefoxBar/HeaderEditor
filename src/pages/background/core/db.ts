import { TABLE_NAMES_ARR } from '@/share/core/constant';
import { upgradeRuleFormat } from '@/share/core/rule-utils';
import { getGlobal } from '@/share/core/utils';

/**
 * 数据库版本。规则数据格式的迁移全部挂在版本号上：
 * - 4：引入 condition 结构
 * - 5：修改头的规则改用 headerItems（set / append / remove）
 */
export const DB_VERSION = 5;

/**
 * 逐条迁移单个表。
 *
 * 必须在 upgrade 事务里同步执行，不能再 await 其它异步操作。
 * 单条规则迁移失败时只记录日志，不能让整个版本事务 abort，
 * 否则数据库会打不开，用户只能清数据。
 */
function upgradeStore(os: IDBObjectStore) {
  const request = os.openCursor();
  request.onsuccess = () => {
    const cursor = request.result;
    if (!cursor) {
      return;
    }
    try {
      const rule = cursor.value;
      // keyPath 是 id，必须与主键一致，否则 update 会抛 DataError
      rule.id = Number(cursor.key);
      cursor.update(upgradeRuleFormat(rule));
    } catch (e) {
      console.error('[db] upgrade rule failed', e, cursor.key);
    }
    cursor.continue();
  };
}

export function getDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const dbOpenRequest = getGlobal().indexedDB.open(
      'headereditor',
      DB_VERSION,
    );

    dbOpenRequest.onsuccess = () => {
      const db = dbOpenRequest.result;
      // 其它上下文请求升级时主动让路，否则新的 upgrade 事务会被阻塞
      db.onversionchange = () => db.close();
      resolve(db);
    };

    dbOpenRequest.onerror = e => {
      console.error(e);
      reject(e);
    };

    dbOpenRequest.onblocked = () => {
      // 有其它连接没关闭时升级会一直等下去。正常不应该出现，
      // 出现即说明某个上下文没有处理 versionchange。
      console.warn('[db] upgrade blocked by another connection');
    };

    dbOpenRequest.onupgradeneeded = event => {
      const db = dbOpenRequest.result;
      const tx = dbOpenRequest.transaction;
      if (!tx) {
        return;
      }
      TABLE_NAMES_ARR.forEach(table => {
        if (!tx.objectStoreNames.contains(table)) {
          db.createObjectStore(table, { keyPath: 'id', autoIncrement: true });
          return;
        }
        // 全新安装（oldVersion === 0）没有旧数据，不需要逐条迁移
        if (event.oldVersion > 0) {
          upgradeStore(tx.objectStore(table));
        }
      });
    };
  });
}
