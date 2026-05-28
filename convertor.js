function convertQuestionnaire(response) {
  const questionnaire = {
    questionnaireId: response.questionnaireId,
    templateNumber: response.templateNumber,
    sections: []
  }

  const questionMap = new Map()
  let currentSection = null

  const parseRichText = text => {
    const result = []
    const regex = /<b>(.*?)<\/b>/g
    let lastIndex = 0
    let match

    while ((match = regex.exec(text))) {
      const before = text.slice(lastIndex, match.index)
      if (before) result.push({ text: cleanTags(before) })

      result.push({
        text: cleanTags(match[1]),
        bold: true
      })

      lastIndex = regex.lastIndex
    }

    const rest = text.slice(lastIndex)
    if (rest) result.push({ text: cleanTags(rest) })

    return result.filter(item => item.text.trim())
  }

  const cleanTags = text => {
    return text
      .replace(/<multiple>/g, '')
      .replace(/<checkbox>/g, '')
      .replace(/<input>/g, '')
      .replace(/<b>/g, '')
      .replace(/<\/b>/g, '')
      .replace(/\s+/g, ' ')
      .trim()
  }

  const getInputSuffix = text => {
    const match = text.match(/<input>(.*)$/)
    return match?.[1]?.trim() || undefined
  }

  const isOptionTitle = text => {
    return /^<b>?[A-Z]\./.test(text) || /^[A-Z]\./.test(text)
  }

  const getOrCreateQuestion = questionNumber => {
    if (!currentSection) return null

    let question = questionMap.get(questionNumber)

    if (!question) {
      question = {
        id: questionNumber,
        questionNumber,
        title: [],
        options: []
      }

      questionMap.set(questionNumber, question)
      currentSection.questions.push(question)
    }

    return question
  }

  const getOrCreateOptionGroup = (question, optionLetter) => {
    let option = question.options.find(item => item.group === optionLetter)

    if (!option) {
      option = {
        group: optionLetter,
        label: []
      }

      question.options.push(option)
    }

    return option
  }

  const handleQuestion1F = (question, text) => {
    question.children ||= []

    let childQuestion = question.children.find(item => item.id === '1.F')

    if (!childQuestion) {
      childQuestion = {
        id: '1.F',
        questionNumber: '1',
        title: [],
        visibleWhen: {
          questionId: '1',
          operator: 'includes',
          value: 'Ac'
        },
        options: []
      }

      question.children.push(childQuestion)
    }

    if (text.includes('<checkbox>是')) {
      childQuestion.options.push({
        value: 'F',
        label: parseRichText(cleanTags(text)),
        input: {
          type: 'text',
          prefix: 'Y:'
        }
      })
      return
    }

    if (text.includes('<checkbox>否')) {
      childQuestion.options.push({
        value: 'F',
        label: parseRichText(cleanTags(text)),
        submitValue: 'N'
      })
      return
    }

    childQuestion.title.push(...parseRichText(cleanTags(text)))
  }

  const handleAnswer = (key, text) => {
    const match = key.match(/^AT_(\d+)_([A-Z])(?:_([a-z]))?_/)
    if (!match) return

    const [, questionNumber, optionLetter, subLetter] = match
    const question = questionMap.get(questionNumber)
    if (!question) return

    if (questionNumber === '1' && optionLetter === 'F') {
      handleQuestion1F(question, text)
      return
    }

    if (subLetter) {
      const parent = getOrCreateOptionGroup(question, optionLetter)

      parent.children ||= []
      parent.children.push({
        value: `${optionLetter}${subLetter}`,
        label: parseRichText(text)
      })

      return
    }

    let option = question.options.find(item => item.value === optionLetter)

    if (!option) {
      option = {
        value: optionLetter,
        label: []
      }

      question.options.push(option)
    }

    if (isOptionTitle(text)) {
      option.label.push(...parseRichText(text))
    } else {
      option.description ||= []
      option.description.push(...parseRichText(text))
    }
  }

  for (const item of response.textList) {
    const { key, text } = item

    if (!/^(TT|QT|AT)_/.test(key)) continue

    if (key.startsWith('TT_')) {
      currentSection = {
        id: key.replace(/_\d+$/, ''),
        title: parseRichText(text),
        questions: []
      }

      questionnaire.sections.push(currentSection)
      continue
    }

    if (key.startsWith('QT_')) {
      const match = key.match(/^QT_(\d+)_/)
      const questionNumber = match?.[1]
      if (!questionNumber) continue

      const question = getOrCreateQuestion(questionNumber)
      if (!question) continue

      if (text.includes('<multiple>')) {
        question.multiple = true
      }

      const cleanText = cleanTags(text)

      if (cleanText) {
        question.title.push(...parseRichText(cleanText))
      }

      if (text.includes('<input>')) {
        question.answerNumber = 'A'
        question.input = {
          type: 'number',
          suffix: getInputSuffix(text)
        }

        delete question.options
      }

      continue
    }

    if (key.startsWith('AT_')) {
      handleAnswer(key, text)
    }
  }

  for (const section of questionnaire.sections) {
    for (const question of section.questions) {
      if (question.options?.length === 0) {
        delete question.options
      }

      for (const option of question.options || []) {
        if (option.description?.length === 0) {
          delete option.description
        }

        if (option.children?.length === 0) {
          delete option.children
        }
      }
    }
  }

  return questionnaire
}
