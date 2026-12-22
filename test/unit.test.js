import test from 'node:test';
import assert from 'node:assert/strict';
import { checkFinding, cleanCitations, numbersIn, quoteFound } from '../server/verify.js';
import { gradeSource, typeByDomain } from '../server/grade.js';
import { apaMd, authorList } from '../server/apa.js';
import { LEVELS, downstream, estimate } from '../server/stages.js';

test('quotes must really be in the text, also in Thai', () => {
  assert.ok(quoteFound('ตลาดมีมูลค่า 1,200 ล้านบาท', 'รายงานระบุว่า ตลาดมีมูลค่า  1,200 ล้านบาท ในปี 2567'));
  assert.ok(quoteFound('Market grew … by 12 percent', 'The market grew quickly, by 12 percent.'));
  assert.ok(!quoteFound('ตลาดมีมูลค่า 1,300 ล้านบาท', 'ตลาดมีมูลค่า 1,200 ล้านบาท'));
  assert.ok(!quoteFound('', 'x')); assert.ok(!quoteFound('the', 'the'));
});
test('numbers: Thai digits and separators', () => assert.deepEqual(numbersIn('๑,๒๕๐ ล้าน 12.50% [S33]'), ['1250', '12.50']));
test('claims without real support are downgraded', () => {
  const src = new Map([[1, { text: 'Sales rose 12 percent in 2024 across Thailand' }]]);
  const f = (o) => checkFinding(o, src);
  assert.equal(f({ text: 'a', kind: 'fact', evidence: [{ source: 'S1', quote: 'Sales rose 12 percent' }] }).kind, 'fact');
  assert.deepEqual(f({ text: 'a', kind: 'fact', evidence: [{ source: 'S1', quote: 'Sales fell 40 percent' }] }).flags, ['quote_not_found']);
  assert.equal(f({ text: 'a', kind: 'fact', evidence: [{ source: 'S9', quote: 'Sales rose 12 percent' }] }).kind, 'unverified');
  assert.equal(f({ text: 'a', kind: 'inference', evidence: [] }).kind, 'hypothesis');
  assert.ok(f({ text: 'rose 21%', kind: 'fact', evidence: [{ source: 'S1', quote: 'Sales rose 12 percent' }] }).flags.includes('number_check'));
  assert.ok(!f({ text: 'ปี 2567', kind: 'fact', evidence: [{ source: 'S1', quote: 'Sales rose 12 percent' }] }).flags.includes('number_check'));
});
test('unknown citations are stripped', () => assert.equal(cleanCitations('a [S1, S9] b [S9]', new Set([1])), 'a [S1] b '));
test('grades are deterministic and capped by what was read', () => {
  const ai = { method: { score: 3 }, sample: { score: 3 }, relevance: { score: 3 }, area: { score: 3 }, consistency: { score: 3 } };
  const s = { type: 'journal', year: 2025, read_level: 'full' };
  assert.equal(gradeSource(s, ai, 2026).grade, 'A'); assert.equal(gradeSource(s, ai, 2026).percent, 100);
  assert.equal(gradeSource({ ...s, read_level: 'metadata' }, ai, 2026).grade, 'C');
  assert.equal(gradeSource(s, { ...ai, relevance: { score: 0 } }, 2026).grade, 'D');
  assert.equal(gradeSource(s, null).grade, null);
  assert.ok(gradeSource(s, { ...ai, method: { score: null } }, 2026).percent < 100);
  assert.equal(typeByDomain('https://www.nso.go.th/x'), 'government'); assert.equal(typeByDomain('https://notgo.th.example.com'), null);
});
test('APA 7', () => {
  assert.equal(apaMd({ type: 'journal', provider: 'openalex', title: 'A study', names: [{ family: 'Doe', given: 'Jane Mary' }, { family: 'Lee', given: 'Bo-ra' }], year: 2023, venue: 'Journal', volume: '5', issue: '2', pages: '1–9', doi: '10.1/x' }), 'Doe, J. M., & Lee, B.-R. (2023). A study. *Journal, 5*(2), 1–9. https://doi.org/10.1/x');
  assert.equal(apaMd({ type: 'news', provider: 'tavily', title: 'หัวข้อข่าว', authors: [], year: null, venue: 'example.com', url: 'https://example.com/a' }), '*หัวข้อข่าว.* (ม.ป.ป.). example.com. https://example.com/a');
  assert.equal(authorList({ authors: ['สมชาย ใจดี', 'สมหญิง รักเรียน'] }), 'สมชาย ใจดี และ สมหญิง รักเรียน');
});
test('levels differ and later stages are reached', () => {
  const c = Object.keys(LEVELS).map((k) => estimate(k)); for (let i = 1; i < c.length; i++) assert.ok(c[i].ai > c[i - 1].ai || c[i].openalex > c[i - 1].openalex);
  assert.deepEqual([...downstream(1).keys()], [2, 3, 4, 5, 6, 7, 8, 9]); assert.deepEqual([...downstream(8)], [[9, 'direct']]);
});
