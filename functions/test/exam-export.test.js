const test = require('node:test')
const assert = require('node:assert/strict')
const { EXAM_EXPORT_HEADERS, buildExamExportRows } = require('../src/exam/export')

test('exports every category for manual grading, with the answer key as a reference', () => {
  const rows = buildExamExportRows({
    team: { teamId: 'team-1', teamName: 'Team One' }, packet: { name: 'Packet A' },
    questions: [
      { number: 1, category: 'Short Answer' },
      { number: 26, category: 'List-Based' },
      { number: 29, category: 'Calculation' }
    ],
    answerKeys: { 1: { answer: 'key' }, 26: { answer: 'A, B' } },
    // An attempt saved while answers were still graded automatically can hold verdicts.
    attempt: { answers: { 1: 'response', 26: 'B, A', 29: '12' }, verdicts: { 26: 'Correct' } }
  })
  assert.deepEqual(EXAM_EXPORT_HEADERS, ['Team', 'Team ID', 'Packet', 'Question', 'Category', 'Submitted Answer', 'Answer Key', 'Judge Score'])
  for (const row of rows) assert.deepEqual(Object.keys(row), EXAM_EXPORT_HEADERS)
  assert.deepEqual(rows.map((row) => [row['Submitted Answer'], row['Answer Key'], row['Judge Score']]),
    [['response', 'key', ''], ['B, A', 'A, B', ''], ['12', '', '']])
})

test('leaves unanswered questions and missing keys blank', () => {
  const [row] = buildExamExportRows({
    team: {}, packet: {}, questions: [{ number: 21, category: 'Long Answer' }], answerKeys: {}
  })
  assert.equal(row['Submitted Answer'], '')
  assert.equal(row['Answer Key'], '')
  assert.equal(row['Judge Score'], '')
})
