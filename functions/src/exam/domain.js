const PACKET_CATEGORIES = [
  ...Array(20).fill('Short Answer'),
  ...Array(5).fill('Long Answer'),
  ...Array(3).fill('List-Based'),
  ...Array(2).fill('Calculation')
]

const QUESTION_DURATIONS = Object.freeze({
  'Short Answer': 14_000,
  'Long Answer': 25_000,
  'List-Based': 25_000,
  Calculation: 60_000
})

function validatePacketQuestions(questions) {
  if (!Array.isArray(questions) || questions.length !== PACKET_CATEGORIES.length) {
    throw new Error('A packet must contain exactly 30 questions.')
  }

  questions.forEach((question, index) => {
    if (!question || question.number !== index + 1) {
      throw new Error(`Question numbers must be unique and ordered from 1 to 30 (row ${index + 1}).`)
    }
    if (question.category !== PACKET_CATEGORIES[index]) {
      throw new Error(`Question ${index + 1} must use category ${PACKET_CATEGORIES[index]}.`)
    }
    if (typeof question.question !== 'string' || !question.question.trim()) {
      throw new Error(`Question ${index + 1} requires question text.`)
    }
    // The answer is an optional note for judges, who mark every question by hand.
    if (question.answer !== undefined && typeof question.answer !== 'string') {
      throw new Error(`Question ${index + 1} answer must be text.`)
    }
  })

  return true
}

function questionDurationMs(category) {
  const duration = QUESTION_DURATIONS[category]
  if (!duration) throw new Error('Unknown question category.')
  return duration
}

function categoryForQuestion(number) {
  if (!Number.isInteger(number) || number < 1 || number > PACKET_CATEGORIES.length) {
    throw new Error('Invalid packet question number.')
  }
  return PACKET_CATEGORIES[number - 1]
}

module.exports = { validatePacketQuestions, questionDurationMs, categoryForQuestion }
