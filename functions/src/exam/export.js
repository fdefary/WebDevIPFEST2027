const EXAM_EXPORT_HEADERS = [
  'Team', 'Team ID', 'Packet', 'Question', 'Category', 'Submitted Answer', 'Answer Key', 'Judge Score'
]

function buildExamExportRows({ team, packet, questions, answerKeys, attempt = {} }) {
  return questions.map(({ number, category }) => ({
    Team: team.teamName || '',
    'Team ID': team.teamId || '',
    Packet: packet.name || '',
    Question: number,
    Category: category,
    'Submitted Answer': attempt.answers?.[number] ?? '',
    'Answer Key': answerKeys[number]?.answer ?? '',
    'Judge Score': ''
  }))
}

module.exports = { EXAM_EXPORT_HEADERS, buildExamExportRows }
