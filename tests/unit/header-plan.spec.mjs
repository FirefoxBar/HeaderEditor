import assert from 'node:assert';
import {
  addHeaderOps,
  applyHeaderPlan,
  createHeaderPlan,
  foldHeaderItems,
} from '@/share/core/header-plan';

const set = (name, value) => ({ name, value, operation: 'set' });
const append = (name, value) => ({ name, value, operation: 'append' });
const remove = name => ({ name, value: '', operation: 'remove' });

const h = (name, value) => ({ name, value });

function run(headers, ...itemGroups) {
  const plan = createHeaderPlan();
  for (const items of itemGroups) {
    addHeaderOps(plan, items);
  }
  const list = headers.map(x => h(x.name, x.value));
  applyHeaderPlan(list, plan);
  return list.map(x => `${x.name}: ${x.value}`);
}

describe('header-plan', () => {
  describe('createHeaderPlan', () => {
    it('starts empty and does not need a scan', () => {
      const plan = createHeaderPlan();
      assert.deepStrictEqual(plan.list, []);
      assert.strictEqual(plan.needsScan, false);
    });

    it('uses a prototype-less map so weird header names are safe', () => {
      const plan = createHeaderPlan();
      addHeaderOps(plan, [
        append('__proto__', 'x'),
        append('constructor', 'y'),
      ]);
      assert.strictEqual(Object.getPrototypeOf(plan.entries), null);
      assert.strictEqual(plan.list.length, 2);
    });
  });

  describe('addHeaderOps', () => {
    it('append-only plan does not need a scan', () => {
      const plan = createHeaderPlan();
      addHeaderOps(plan, [append('x-a', '1'), append('x-b', '2')]);
      assert.strictEqual(plan.needsScan, false);
      assert.strictEqual(plan.list.length, 2);
    });

    it('set / remove mark the plan as needing a scan', () => {
      const setPlan = createHeaderPlan();
      addHeaderOps(setPlan, [set('x-a', '1')]);
      assert.strictEqual(setPlan.needsScan, true);

      const removePlan = createHeaderPlan();
      addHeaderOps(removePlan, [remove('x-a')]);
      assert.strictEqual(removePlan.needsScan, true);
    });

    it('folds case-insensitively into one entry', () => {
      const plan = createHeaderPlan();
      addHeaderOps(plan, [set('X-A', '1'), append('x-a', '2')]);
      assert.strictEqual(plan.list.length, 1);
      assert.strictEqual(plan.list[0].name, 'x-a');
      assert.deepStrictEqual(plan.list[0].values, ['1', '2']);
    });

    it('ignores items without a name', () => {
      const plan = createHeaderPlan();
      addHeaderOps(plan, [set('', '1'), set('', '2')]);
      assert.strictEqual(plan.list.length, 0);
    });

    it('set overrides previous operations on the same header', () => {
      const plan = createHeaderPlan();
      addHeaderOps(plan, [append('x-a', '1')]);
      addHeaderOps(plan, [set('x-a', '2')]);
      assert.deepStrictEqual(plan.list[0].values, ['2']);
      assert.strictEqual(plan.list[0].mode, 1);
    });

    it('remove clears collected values', () => {
      const plan = createHeaderPlan();
      addHeaderOps(plan, [append('x-a', '1'), append('x-a', '2')]);
      addHeaderOps(plan, [remove('x-a')]);
      assert.deepStrictEqual(plan.list[0].values, []);
      assert.strictEqual(plan.list[0].mode, 2);
    });

    it('append after remove degrades to a replace', () => {
      const plan = createHeaderPlan();
      addHeaderOps(plan, [remove('x-a')]);
      addHeaderOps(plan, [append('x-a', '1')]);
      assert.deepStrictEqual(plan.list[0].values, ['1']);
      assert.strictEqual(plan.needsScan, true);
    });
  });

  describe('applyHeaderPlan', () => {
    it('appends without touching existing headers', () => {
      assert.deepStrictEqual(
        run([h('a', '1'), h('b', '2')], [append('c', '3')]),
        ['a: 1', 'b: 2', 'c: 3'],
      );
    });

    it('keeps multiple appended values in order', () => {
      assert.deepStrictEqual(
        run([], [append('accept', 'text/html'), append('accept', 'image/png')]),
        ['accept: text/html', 'accept: image/png'],
      );
    });

    it('set replaces the first occurrence and drops the rest', () => {
      assert.deepStrictEqual(
        run([h('a', '1'), h('b', '2'), h('a', '3')], [set('a', 'x')]),
        ['a: x', 'b: 2'],
      );
    });

    it('set on a missing header appends at the end', () => {
      assert.deepStrictEqual(run([h('a', '1')], [set('b', '2')]), [
        'a: 1',
        'b: 2',
      ]);
    });

    it('set matches existing headers case-insensitively', () => {
      assert.deepStrictEqual(
        run([h('Content-Type', 'a')], [set('content-type', 'b')]),
        ['Content-Type: b'],
      );
    });

    it('remove drops all occurrences', () => {
      assert.deepStrictEqual(
        run([h('a', '1'), h('b', '2'), h('A', '3')], [remove('a')]),
        ['b: 2'],
      );
    });

    it('remove of a missing header is a no-op', () => {
      assert.deepStrictEqual(run([h('a', '1')], [remove('b')]), ['a: 1']);
    });

    it('set then append on the same header keeps the set first', () => {
      assert.deepStrictEqual(
        run([h('a', 'old')], [set('a', 'new'), append('a', 'extra')]),
        ['a: new', 'a: extra'],
      );
    });

    it('mixed rules preserve original order of untouched headers', () => {
      assert.deepStrictEqual(
        run(
          [h('a', '1'), h('b', '2'), h('c', '3'), h('d', '4')],
          [set('c', 'x')],
          [append('d', 'y'), remove('b')],
          [set('e', 'z')],
        ),
        ['a: 1', 'c: x', 'd: 4', 'd: y', 'e: z'],
      );
    });

    it('empty plan leaves headers untouched', () => {
      assert.deepStrictEqual(run([h('a', '1')], []), ['a: 1']);
    });

    it('works in place without allocating a new array', () => {
      const headers = [h('a', '1'), h('a', '2')];
      const plan = createHeaderPlan();
      addHeaderOps(plan, [set('a', 'x')]);
      applyHeaderPlan(headers, plan);
      assert.strictEqual(headers.length, 1);
      assert.deepStrictEqual(headers[0], { name: 'a', value: 'x' });
    });
  });

  describe('foldHeaderItems', () => {
    it('keeps only the last set for duplicate header names', () => {
      assert.deepStrictEqual(
        foldHeaderItems([set('x-a', '1'), set('x-a', '2')]),
        [set('x-a', '2')],
      );
    });

    it('remove overrides earlier operations on the same header', () => {
      assert.deepStrictEqual(
        foldHeaderItems([set('x-a', '1'), append('x-a', '2'), remove('x-a')]),
        [remove('x-a')],
      );
    });

    it('append after remove becomes a set', () => {
      assert.deepStrictEqual(
        foldHeaderItems([remove('x-a'), append('x-a', '2')]),
        [set('x-a', '2')],
      );
    });

    it('set followed by append keeps both values in order', () => {
      assert.deepStrictEqual(
        foldHeaderItems([set('x-a', '1'), append('x-a', '2')]),
        [set('x-a', '1'), append('x-a', '2')],
      );
    });

    it('preserves case-insensitive folding and distinct headers', () => {
      assert.deepStrictEqual(
        foldHeaderItems([
          set('X-A', '1'),
          append('x-a', '2'),
          append('x-b', '3'),
        ]),
        [set('x-a', '1'), append('x-a', '2'), append('x-b', '3')],
      );
    });
  });
});
