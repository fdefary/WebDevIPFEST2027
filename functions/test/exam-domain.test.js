const test = require('node:test')
const assert = require('node:assert/strict')
const { validatePacketQuestions, questionDurationMs, categoryForQuestion } = require('../src/exam/domain')

const categories = [
  ...Array(20).fill('Short Answer'),
  ...Array(5).fill('Long Answer'),
  ...Array(3).fill('List-Based'),
  ...Array(2).fill('Calculation')
]

function packet() {
  return categories.map((category, index) => ({
    number: index + 1,
    question: `Question ${index + 1}`,
    answer: `Answer ${index + 1}`,
    category
  }))
}

test('accepts a packet with the required count, order, and exact categories', () => {
  assert.equal(validatePacketQuestions(packet()), true)
})

test('rejects missing, duplicated, or out-of-order packet questions', () => {
  const missing = packet().slice(1)
  const duplicate = packet()
  duplicate[1].number = 1
  const wrongCategory = packet()
  wrongCategory[0].category = 'short answer'

  assert.throws(() => validatePacketQuestions(missing), /30 questions/)
  assert.throws(() => validatePacketQuestions(duplicate), /number/i)
  assert.throws(() => validatePacketQuestions(wrongCategory), /category|order/i)
})

test('accepts blank or missing answers, which judges mark by hand', () => {
  const questions = packet()
  for (const question of questions) question.answer = ''
  delete questions[28].answer
  assert.equal(validatePacketQuestions(questions), true)
})

test('rejects an answer that is not text', () => {
  const questions = packet()
  questions[0].answer = 12
  assert.throws(() => validatePacketQuestions(questions), /Question 1.*answer.*text/i)
})

test('uses the fixed duration for each exact question category', () => {
  assert.deepEqual(Object.fromEntries(categories.filter((value, index) => categories.indexOf(value) === index).map((category) => [category, questionDurationMs(category)])), {
    'Short Answer': 14000,
    'Long Answer': 25000,
    'List-Based': 25000,
    Calculation: 60000
  })
  assert.throws(() => questionDurationMs('short answer'), /category/i)
})

test('maps packet positions to the fixed category order', () => {
  assert.equal(categoryForQuestion(1), 'Short Answer')
  assert.equal(categoryForQuestion(21), 'Long Answer')
  assert.equal(categoryForQuestion(26), 'List-Based')
  assert.equal(categoryForQuestion(29), 'Calculation')
  assert.throws(() => categoryForQuestion(31), /question/i)
})
