/**
 * HeaderPlan 微基准。
 *
 * 只依赖纯函数模块，不碰浏览器 API，因此可以直接在 Node 下跑：
 *   npm run bench:header
 *   npm run bench:header -- --json temp/bench/header-plan.json
 *
 * 输出为 Markdown 表格，便于直接追加到 $GITHUB_STEP_SUMMARY。
 * 结果只用于横向对比（同一台机器、同一次运行），不做硬性阈值。
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import {
  addHeaderOps,
  applyHeaderPlan,
  createHeaderPlan,
} from '@/share/core/header-plan';

const MIN_TIME_MS = 300;
const REPEATS = 3;
let sink = 0;

/* ------------------------------- fixtures ------------------------------- */

const COMMON_HEADERS = [
  'accept',
  'accept-encoding',
  'accept-language',
  'cache-control',
  'connection',
  'content-type',
  'cookie',
  'origin',
  'referer',
  'user-agent',
];

/** 生成 size 个互不相同的头，模拟真实请求 */
function createHeaders(size) {
  const list = new Array(size);
  for (let i = 0; i < size; i++) {
    list[i] = {
      name: `${COMMON_HEADERS[i % COMMON_HEADERS.length]}-${i}`,
      value: `value-${i}`,
    };
  }
  return list;
}

/** 生成 size 个同名头，模拟多个 set-cookie */
function createDuplicateHeaders(size, name = 'set-cookie') {
  const list = new Array(size);
  for (let i = 0; i < size; i++) {
    list[i] = { name, value: `value-${i}` };
  }
  return list;
}

/** 大小写混合的头名，验证 toLowerCase 折叠 */
function createMixedCaseHeaders(size) {
  const list = new Array(size);
  for (let i = 0; i < size; i++) {
    const name = `X-Header-${i}`;
    list[i] = {
      name: i % 2 === 0 ? name.toUpperCase() : name.toLowerCase(),
      value: `value-${i}`,
    };
  }
  return list;
}

function cloneHeaders(source) {
  const out = new Array(source.length);
  for (let i = 0; i < source.length; i++) {
    out[i] = { name: source[i].name, value: source[i].value };
  }
  return out;
}

const set = (name, value) => ({ name, value, operation: 'set' });
const append = (name, value) => ({ name, value, operation: 'append' });
const remove = name => ({ name, value: '', operation: 'remove' });

/* -------------------------------- harness -------------------------------- */

function bench(name, fn) {
  // 预热，让 JIT 稳定
  for (let i = 0; i < 5000; i++) {
    fn();
  }

  let best = null;
  let iterations = 500;
  for (let repeat = 0; repeat < REPEATS; repeat++) {
    for (;;) {
      const start = performance.now();
      for (let i = 0; i < iterations; i++) {
        fn();
      }
      const elapsed = performance.now() - start;
      if (elapsed >= MIN_TIME_MS || iterations >= 20_000_000) {
        // 取多轮最小值，抵消 GC / 调度抖动
        if (!best || elapsed < best.elapsed) {
          best = { iterations, elapsed };
        }
        break;
      }
      // 按实测耗时外推下一轮规模，避免多轮空转
      iterations = Math.max(
        iterations * 2,
        Math.ceil((iterations * MIN_TIME_MS) / Math.max(elapsed, 0.01)),
      );
    }
  }

  return {
    name,
    iterations: best.iterations,
    elapsed: Number(best.elapsed.toFixed(1)),
    nsPerOp: (best.elapsed * 1e6) / best.iterations,
    opsPerSec: (best.iterations * 1e3) / best.elapsed,
  };
}

function renderTable(results) {
  const lines = [
    '| Case | iterations | ns/op | ops/sec |',
    '| --- | ---: | ---: | ---: |',
  ];
  for (const r of results) {
    lines.push(
      `| ${r.name} | ${r.iterations} | ${r.nsPerOp.toFixed(1)} | ${Math.round(r.opsPerSec).toLocaleString('en-US')} |`,
    );
  }
  return lines.join('\n');
}

/* --------------------------------- cases --------------------------------- */

function runCases() {
  const results = [];
  const base40 = createHeaders(40);

  // 0. 基线：只做数据准备，用于估算 fixture 开销
  results.push(
    bench('baseline: clone 40 headers', () => {
      const headers = cloneHeaders(base40);
      sink += headers.length;
    }),
  );

  // 1. 单条 set 规则 / 40 个现有头
  const setRule = [set('x-set', '1')];
  results.push(
    bench('1 × set / 40 headers', () => {
      const headers = cloneHeaders(base40);
      const plan = createHeaderPlan();
      addHeaderOps(plan, setRule);
      applyHeaderPlan(headers, plan);
      sink += headers.length;
    }),
  );

  // 2. 单条 append 规则：append-only 不需要扫描现有头
  const appendRule = [append('x-append', '1')];
  {
    const plan = createHeaderPlan();
    addHeaderOps(plan, appendRule);
    if (plan.needsScan) {
      throw new Error('append-only plan should not need a scan');
    }
  }
  results.push(
    bench('1 × append / 40 headers', () => {
      const headers = cloneHeaders(base40);
      const plan = createHeaderPlan();
      addHeaderOps(plan, appendRule);
      applyHeaderPlan(headers, plan);
      sink += headers.length;
    }),
  );

  // 3. 三条混合规则
  const mixedRules = [set('x-a', '1'), append('x-b', '2'), remove('x-c')];
  results.push(
    bench('3 × mixed (set/append/remove) / 40 headers', () => {
      const headers = cloneHeaders(base40);
      const plan = createHeaderPlan();
      addHeaderOps(plan, mixedRules);
      applyHeaderPlan(headers, plan);
      sink += headers.length;
    }),
  );

  // 4. 响应头场景：两组规则（响应头规则 + 响应体规则）
  const groupA = [set('x-a', '1'), set('x-b', '2'), append('x-c', '3')];
  const groupB = [set('x-d', '4'), remove('x-e'), append('x-f', '5')];
  const mergedRules = [...groupA, ...groupB];

  results.push(
    bench('two-pass: 2 × plan / 40 headers', () => {
      const headers = cloneHeaders(base40);
      const planA = createHeaderPlan();
      addHeaderOps(planA, groupA);
      applyHeaderPlan(headers, planA);
      const planB = createHeaderPlan();
      addHeaderOps(planB, groupB);
      applyHeaderPlan(headers, planB);
      sink += headers.length;
    }),
  );

  results.push(
    bench('merged-copy: concat then 1 plan / 40 headers', () => {
      const headers = cloneHeaders(base40);
      const rules = mergedRules.slice();
      const plan = createHeaderPlan();
      addHeaderOps(plan, rules);
      applyHeaderPlan(headers, plan);
      sink += headers.length;
    }),
  );

  results.push(
    bench('merged-groups: 2 groups, 1 plan / 40 headers', () => {
      const headers = cloneHeaders(base40);
      const plan = createHeaderPlan();
      addHeaderOps(plan, groupA);
      addHeaderOps(plan, groupB);
      applyHeaderPlan(headers, plan);
      sink += headers.length;
    }),
  );

  // 5. 大小写混合的头名
  const mixedCase = createMixedCaseHeaders(40);
  results.push(
    bench('case-mixed names / 40 headers', () => {
      const headers = cloneHeaders(mixedCase);
      const plan = createHeaderPlan();
      addHeaderOps(plan, [set('x-header-1', '1'), append('x-header-3', '2')]);
      applyHeaderPlan(headers, plan);
      sink += headers.length;
    }),
  );

  // 6. 大量重复同名头
  const duplicates = createDuplicateHeaders(20);
  results.push(
    bench('20 duplicates, 1 set + 1 remove', () => {
      const headers = cloneHeaders(duplicates);
      const plan = createHeaderPlan();
      addHeaderOps(plan, [set('set-cookie', 'merged'), remove('x-none')]);
      applyHeaderPlan(headers, plan);
      sink += headers.length;
    }),
  );

  // 7. 无匹配头的纯扫描（needsScan 为 true 但计划里没有对应头）
  results.push(
    bench('1 set (no existing match) / 40 headers', () => {
      const headers = cloneHeaders(base40);
      const plan = createHeaderPlan();
      addHeaderOps(plan, [set('x-absent', '1')]);
      applyHeaderPlan(headers, plan);
      sink += headers.length;
    }),
  );

  return results;
}

/* ---------------------------------- main --------------------------------- */

async function main() {
  const jsonIndex = process.argv.indexOf('--json');
  const jsonPath = jsonIndex !== -1 ? process.argv[jsonIndex + 1] : undefined;

  const results = runCases();

  console.log('### Header plan benchmark\n');
  console.log(renderTable(results));
  console.log(
    `\n> node ${process.version} · ${MIN_TIME_MS}ms/case · sink=${sink} (防死代码消除)`,
  );

  if (jsonPath) {
    const target = path.resolve(process.cwd(), jsonPath);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(
      target,
      JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          node: process.version,
          minTimeMs: MIN_TIME_MS,
          cases: results,
        },
        null,
        2,
      ),
      'utf8',
    );
    console.log(`\nJSON written to ${target}`);
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
