import { Document, isScalar, parse, visit } from 'yaml'
import { z } from 'zod'

const dataSchema = z.record(z.string(), z.unknown())

const FRONT_MATTER = /^---[ \t]*\r?\n([\s\S]*?)^---[ \t]*(?:\r?\n|$)/m

// A date-only text would be read as a date by YAML 1.1 readers: keep it quoted.
// Full timestamps stay plain, as the old files have them.
const DATE_LIKE = /^\d{4}-\d{2}-\d{2}$/
// Text with , [ ] { } is quoted, as the old files have it.
const FLOW_CHARS = /[,[\]{}]/
// A key and text that do not fit on one line are written as a folded block,
// as the old files have it.
const LINE_WIDTH = 80

export interface FrontMatterFile {
  data: Record<string, unknown>
  content: string
}

/**
 * Splits a Markdown file into its YAML front matter and its body.
 * A file with no front matter gives empty data and the whole text as body.
 * Dates stay as strings (the YAML core schema has no date type); the Zod
 * schemas turn them into dates where needed.
 */
export function parseFrontMatter(text: string): FrontMatterFile {
  const match = FRONT_MATTER.exec(text)
  if (!match) return { data: {}, content: text }

  // An empty block parses to null.
  const parsed = dataSchema.nullable().parse(parse(match[1]))

  return {
    data: parsed ?? {},
    content: text.slice(match[0].length),
  }
}

/**
 * Writes front matter and body as one file. Quotes and long-text folding
 * match what the old `gray-matter` wrote, so saved files give no diff.
 */
export function stringifyFrontMatter(
  content: string,
  data: Record<string, unknown>,
): string {
  const doc = new Document(data)
  visit(doc, {
    Pair(_key, pair) {
      const { key, value } = pair
      if (!isScalar(key) || !isScalar(value)) return
      if (typeof value.value !== 'string') return
      if (`${String(key.value)}: ${value.value}`.length > LINE_WIDTH) {
        if (value.value.includes(' ')) value.type = 'BLOCK_FOLDED'
      } else if (DATE_LIKE.test(value.value) || FLOW_CHARS.test(value.value)) {
        value.type = 'QUOTE_SINGLE'
      }
    },
  })
  const yaml = doc
    .toString({ singleQuote: true, lineWidth: LINE_WIDTH })
    .trimEnd()

  return `---\n${yaml}\n---\n${content}`
}
