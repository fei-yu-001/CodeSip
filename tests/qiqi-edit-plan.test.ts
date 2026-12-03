import test from 'node:test';
import assert from 'node:assert/strict';
import { planQiqiEdit } from '../web/src/qiqiEditPlan';

test('edits replace exactly one selected block and preserve BOM, CRLF and surrounding bytes', () => {
  const source = '\uFEFF# 标题\r\n原来的段落\r\n保留末行\r\n';
  const plan = planQiqiEdit(source, {
    oldText: '原来的段落',
    newText: '修改后的段落',
    summary: '纠正表述',
  });
  assert.equal(plan.content, '\uFEFF# 标题\r\n修改后的段落\r\n保留末行\r\n');
  assert.equal(plan.line, 2);
  assert.equal(source.includes('修改后'), false);
});
test('an ambiguous or stale edit never guesses a replacement', () => {
  for (const source of ['段落\n段落', '已经修改过'])
    assert.throws(
      () => planQiqiEdit(source, { oldText: '段落', newText: '更正', summary: '修改' }),
      /多次|未找到/,
    );
  assert.throws(
    () => planQiqiEdit('aaaa', { oldText: 'aaa', newText: 'b', summary: '重叠' }),
    /多次/,
  );
});
test('deletions are explicit and invalid or oversized edits fail before persistence', () => {
  assert.equal(planQiqiEdit('abc', { oldText: 'b', newText: '', summary: '删除' }).content, 'ac');
  for (const edit of [
    { oldText: '', newText: 'b', summary: '修改' },
    { oldText: 'a', newText: 'a', summary: '没有变化' },
    { oldText: 'a', newText: 'x'.repeat(100001), summary: '超长' },
    { oldText: 'a', newText: 'b', summary: '' },
  ])
    assert.throws(() => planQiqiEdit('a', edit));
  assert.throws(
    () =>
      planQiqiEdit('a' + 'b'.repeat(499999), { oldText: 'a', newText: 'aa', summary: '超长文档' }),
    /过长/,
  );
});
