function normalizeText(text) {
  return String(text ?? "")
    .replace(/\s+/g, " ")
    .replace(/ ?：/g, "：")
    .replace(/ ?；/g, "；")
    .replace(/ ?，/g, "，")
    .trim()
}

function splitKey(key) {
  return key.split("_")
}

function stripTags(text) {
  return normalizeText(
    text
      .replace(/<multiple>/g, "")
      .replace(/<checkbox>/g, "")
      .replace(/<input>/g, "")
      .replace(/<\/?b>/g, "")
  )
}

function toRichText(text) {
  const isBold = /<b>/.test(text)
  return [
    {
      text: stripTags(text),
      ...(isBold ? { bold: true } : {}),
    },
  ]
}

function buildQuestionBase(questionId, questionEntries) {
  const ordered = [...questionEntries].sort((a, b) => a.order - b.order)
  const firstText = ordered[0]?.text ?? ""
  const title = ordered
    .slice(0, 2)
    .map((entry) => ({ text: stripTags(entry.text) }))

  const question = {
    id: String(questionId),
    questionNumber: String(questionId),
    title,
  }

  if (/<multiple>/.test(firstText)) {
    question.multiple = true
  }

  const inputEntry = ordered.find((entry) => /<input>/.test(entry.text))
  if (inputEntry && ordered.length === 3) {
    question.answerNumber = "A"
    question.input = {
      type: "number",
      suffix: stripTags(inputEntry.text),
    }
  }

  return question
}

function groupTextList(textList) {
  const sections = []
  const questions = new Map()
  const answers = new Map()

  for (const item of textList) {
    const parts = splitKey(item.key)
    const [kind] = parts

    if (kind === "TT") {
      sections.push({
        sectionId: parts[1],
        order: Number(parts[2]),
        text: item.text,
      })
      continue
    }

    if (kind === "QT") {
      const questionId = parts[1]
      const order = Number(parts[2])
      const list = questions.get(questionId) ?? []
      list.push({ key: item.key, order, text: item.text })
      questions.set(questionId, list)
      continue
    }

    if (kind === "AT") {
      const questionId = parts[1]
      const optionCode = parts.slice(2, -1).join("_")
      const order = Number(parts[parts.length - 1])
      const list = answers.get(questionId) ?? []
      list.push({ key: item.key, optionCode, order, text: item.text })
      answers.set(questionId, list)
    }
  }

  return { sections, questions, answers }
}

function buildOptions(answerEntries) {
  const grouped = new Map()

  for (const entry of answerEntries) {
    const list = grouped.get(entry.optionCode) ?? []
    list.push(entry)
    grouped.set(entry.optionCode, list)
  }

  const optionGroups = [...grouped.entries()]
    .map(([optionCode, entries]) => ({
      optionCode,
      entries: entries.sort((a, b) => a.order - b.order),
      firstOrder: Math.min(...entries.map((entry) => entry.order)),
    }))
    .sort((a, b) => a.firstOrder - b.firstOrder)

  return optionGroups
}

function buildNestedOption(group) {
  return {
    value: group.optionCode.replace(/_/g, ""),
    label: [{ text: stripTags(group.entries[0].text) }],
  }
}

function buildRegularOption(group, childGroups) {
  const rootValue = group.optionCode
  const [first, ...rest] = group.entries
  const labelText = stripTags(first.text)
  const remaining = rest.map((entry) => stripTags(entry.text))
  const option = {}

  if (!childGroups.length) {
    option.value = rootValue
  }

  if (/<b>/.test(first.text)) {
    option.label = [{ text: labelText, bold: true }]
    if (childGroups.length) {
      option.children = childGroups.map(buildNestedOption)
    } else if (remaining.length) {
      option.description = remaining.map((text) => ({ text }))
    }
    return option
  }

  option.label = [
    { text: `${labelText}${remaining[0] ?? ""}` },
    ...remaining.slice(1).map((text) => ({ text })),
  ]

  return option
}

function buildChildQuestion(questionId, group) {
  const promptEntries = group.entries.filter((entry) => !/<checkbox>/.test(entry.text))
  const checkboxEntries = group.entries.filter((entry) => /<checkbox>/.test(entry.text))

  return {
    id: `${questionId}.${group.optionCode}`,
    questionNumber: String(questionId),
    title: promptEntries.map((entry) => ({ text: stripTags(entry.text) })),
    visibleWhen: {
      questionId: String(questionId),
      operator: "includes",
      value: "Ac",
    },
    options: checkboxEntries.map((entry) => {
      const text = stripTags(entry.text)
      const option = {
        value: group.optionCode,
        label: [{ text }],
      }

      if (/<input>/.test(entry.text)) {
        option.input = {
          type: "text",
          prefix: "Y:",
        }
      } else if (/^否/.test(text)) {
        option.submitValue = "N"
      }

      return option
    }),
  }
}

function convertResponseToRender(response) {
  const { sections, questions, answers } = groupTextList(response.textList)
  const sectionList = sections
    .sort((a, b) => Number(a.sectionId) - Number(b.sectionId))
    .map((section) => ({
      id: `TT_${section.sectionId}`,
      title: [{ text: stripTags(section.text) }],
      questions: [],
    }))

  const sectionMap = new Map(sectionList.map((section) => [section.id, section]))

  for (const [questionId, questionEntries] of [...questions.entries()].sort(
    (a, b) => Number(a[0]) - Number(b[0])
  )) {
    const question = buildQuestionBase(questionId, questionEntries)
    const answerEntries = answers.get(questionId) ?? []

    if (answerEntries.length) {
      const optionGroups = buildOptions(answerEntries)
      const regularGroups = optionGroups.filter(
        (group) =>
          !group.optionCode.includes("_") &&
          !group.entries.some((entry) => /<checkbox>/.test(entry.text))
      )
      const childGroups = optionGroups.filter((group) =>
        group.entries.some((entry) => /<checkbox>/.test(entry.text))
      )
      const nestedGroups = optionGroups.filter(
        (group) =>
          group.optionCode.includes("_") &&
          !group.entries.some((entry) => /<checkbox>/.test(entry.text))
      )

      question.options = regularGroups.map((group) => {
        const ownChildren = nestedGroups.filter((nested) =>
          nested.optionCode.startsWith(`${group.optionCode}_`)
        )
        return buildRegularOption(group, ownChildren)
      })

      if (childGroups.length) {
        question.children = childGroups.map((group) => buildChildQuestion(questionId, group))
      }
    }

    const sectionId = `TT_${question.questionNumber}`
    const section = sectionMap.get(sectionId)
    if (section) {
      section.questions.push(question)
    }
  }

  return {
    questionnaireId: response.questionnaireId,
    templateNumber: response.templateNumber,
    sections: sectionList,
  }
}

module.exports = {
  convertResponseToRender,
}
