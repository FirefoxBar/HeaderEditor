import type { HeaderItem } from './types';

/**
 * 把多条规则的头操作折叠成一个按头名索引的计划。
 *
 * 热路径只做两件事：
 * 1. 遍历匹配到的规则，调用 addHeaderOps 合并操作
 * 2. 调用 applyHeaderPlan 对现有头做一次扫描
 *
 * set / remove 会删除同名头，append 只追加；append-only 计划完全不需要扫描现有头。
 */
const MODE_APPEND = 0;
const MODE_REPLACE = 1;
const MODE_REMOVE = 2;

type HeaderPlanMode =
  | typeof MODE_APPEND
  | typeof MODE_REPLACE
  | typeof MODE_REMOVE;

interface HeaderPlanEntry {
  name: string;
  mode: HeaderPlanMode;
  values: string[];
  applied: boolean;
}

export interface HeaderPlan {
  entries: Record<string, HeaderPlanEntry>;
  list: HeaderPlanEntry[];
  needsScan: boolean;
}

export interface MutableHeader {
  name: string;
  value?: string;
}

export function createHeaderPlan(): HeaderPlan {
  return {
    entries: Object.create(null),
    list: [],
    needsScan: false,
  };
}

export function addHeaderOps(plan: HeaderPlan, items: HeaderItem[]): void {
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const name = item.name.toLowerCase();
    if (!name) {
      continue;
    }

    let entry = plan.entries[name];
    if (!entry) {
      entry = {
        name,
        mode: MODE_APPEND,
        values: [],
        applied: false,
      };
      plan.entries[name] = entry;
      plan.list.push(entry);
    }

    if (item.operation === 'remove') {
      entry.mode = MODE_REMOVE;
      entry.values.length = 0;
      plan.needsScan = true;
      continue;
    }

    if (item.operation === 'append') {
      if (entry.mode === MODE_REMOVE) {
        entry.mode = MODE_REPLACE;
        plan.needsScan = true;
      }
      entry.values.push(item.value);
      continue;
    }

    // set 覆盖之前的所有操作，只保留当前值
    entry.mode = MODE_REPLACE;
    entry.values[0] = item.value;
    entry.values.length = 1;
    plan.needsScan = true;
  }
}

/**
 * 原地修改 headers，避免 splice / delete / 额外数组拷贝。
 * 该计划只能应用一次。
 */
export function applyHeaderPlan<T extends MutableHeader>(
  headers: T[],
  plan: HeaderPlan,
): void {
  if (plan.needsScan) {
    let write = 0;
    for (let read = 0; read < headers.length; read++) {
      const header = headers[read];
      const entry = plan.entries[header.name.toLowerCase()];

      if (!entry || entry.mode === MODE_APPEND) {
        headers[write++] = header;
        continue;
      }

      if (entry.mode === MODE_REMOVE) {
        continue;
      }

      // replace：保留第一个同名头的位置，后续同名头删除
      if (entry.applied) {
        continue;
      }
      entry.applied = true;
      header.value = entry.values[0];
      headers[write++] = header;
    }
    headers.length = write;
  }

  const list = plan.list;
  for (let i = 0; i < list.length; i++) {
    const entry = list[i];
    if (entry.mode === MODE_REMOVE) {
      continue;
    }
    const start = entry.mode === MODE_REPLACE && entry.applied ? 1 : 0;
    for (let j = start; j < entry.values.length; j++) {
      headers.push({
        name: entry.name,
        value: entry.values[j],
      } as T);
    }
  }
}

/**
 * 把头操作折叠成 DNR 可以直接消费的形式：每个头名最多一条 set/remove，
 * 其余同名的 append 值保留。
 *
 * DNR 不保证同一条规则内多个同头名操作的覆盖顺序（Chrome/Firefox 实际
 * 保留第一个 set），因此必须先折叠成与 header-plan 一致的语义再交给 DNR。
 */
export function foldHeaderItems(items: HeaderItem[]): HeaderItem[] {
  const plan = createHeaderPlan();
  addHeaderOps(plan, items);

  const result: HeaderItem[] = [];
  const list = plan.list;
  for (let i = 0; i < list.length; i++) {
    const entry = list[i];
    if (entry.mode === MODE_REMOVE) {
      result.push({ name: entry.name, value: '', operation: 'remove' });
      continue;
    }
    if (entry.mode === MODE_REPLACE) {
      result.push({
        name: entry.name,
        value: entry.values[0],
        operation: 'set',
      });
      for (let j = 1; j < entry.values.length; j++) {
        result.push({
          name: entry.name,
          value: entry.values[j],
          operation: 'append',
        });
      }
      continue;
    }
    for (let j = 0; j < entry.values.length; j++) {
      result.push({
        name: entry.name,
        value: entry.values[j],
        operation: 'append',
      });
    }
  }
  return result;
}
