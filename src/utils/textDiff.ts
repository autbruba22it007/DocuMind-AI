/**
 * Deterministic line-based text diff utility for Document Comparisons.
 *
 * Normalization:
 * - Converts CRLF (`\r\n`) and lone CR (`\r`) line endings to LF (`\n`) before splitting.
 * - Preserves all original characters, whitespace, and blank lines within each line.
 */

export type DiffLineType = 'unchanged' | 'added' | 'removed'
export type SideBySideRowType = 'unchanged' | 'added' | 'removed' | 'modified'

export interface UnifiedDiffLine {
  type: DiffLineType
  text: string
  lineA: number | null
  lineB: number | null
}

export interface SideBySideDiffRow {
  type: SideBySideRowType
  leftLineNumber: number | null
  leftText: string | null
  rightLineNumber: number | null
  rightText: string | null
}

export interface TextDiffStats {
  addedCount: number
  removedCount: number
  unchangedCount: number
  totalLinesA: number
  totalLinesB: number
  truncated: boolean
  omittedLinesA: number
  omittedLinesB: number
  algorithm: 'lcs' | 'linear_fallback'
}

export interface TextDiffResult {
  unifiedLines: UnifiedDiffLine[]
  sideBySideRows: SideBySideDiffRow[]
  stats: TextDiffStats
  normalizationNote: string
}

export interface ComputeTextDiffOptions {
  maxTotalLinesPerDoc?: number
  maxLcsCells?: number
}

const DEFAULT_MAX_LINES_PER_DOC = 5_000
const DEFAULT_MAX_LCS_CELLS = 1_500_000
const NORMALIZATION_NOTE =
  'Line endings (CRLF/CR) normalized to LF; original line text and whitespace preserved.'

function splitNormalizedLines(rawText: string): string[] {
  if (!rawText) return []
  return rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n')
}

function buildSideBySideRows(unifiedLines: UnifiedDiffLine[]): SideBySideDiffRow[] {
  const rows: SideBySideDiffRow[] = []
  let i = 0

  while (i < unifiedLines.length) {
    const current = unifiedLines[i]
    if (current.type === 'unchanged') {
      rows.push({
        type: 'unchanged',
        leftLineNumber: current.lineA,
        leftText: current.text,
        rightLineNumber: current.lineB,
        rightText: current.text,
      })
      i += 1
      continue
    }

    const removedRun: UnifiedDiffLine[] = []
    while (i < unifiedLines.length && unifiedLines[i].type === 'removed') {
      removedRun.push(unifiedLines[i])
      i += 1
    }

    const addedRun: UnifiedDiffLine[] = []
    while (i < unifiedLines.length && unifiedLines[i].type === 'added') {
      addedRun.push(unifiedLines[i])
      i += 1
    }

    const pairCount = Math.max(removedRun.length, addedRun.length)
    for (let k = 0; k < pairCount; k++) {
      const rem = removedRun[k]
      const add = addedRun[k]
      if (rem && add) {
        rows.push({
          type: 'modified',
          leftLineNumber: rem.lineA,
          leftText: rem.text,
          rightLineNumber: add.lineB,
          rightText: add.text,
        })
      } else if (rem) {
        rows.push({
          type: 'removed',
          leftLineNumber: rem.lineA,
          leftText: rem.text,
          rightLineNumber: null,
          rightText: null,
        })
      } else if (add) {
        rows.push({
          type: 'added',
          leftLineNumber: null,
          leftText: null,
          rightLineNumber: add.lineB,
          rightText: add.text,
        })
      }
    }
  }

  return rows
}

/**
 * Computes a deterministic line-level diff between `textA` and `textB`.
 * Trims common prefix/suffix in O(N), uses exact LCS when within `maxLcsCells`,
 * and falls back to a linear-time anchor matcher for very large middle sections.
 */
export function computeTextDiff(
  textA: string,
  textB: string,
  options: ComputeTextDiffOptions = {}
): TextDiffResult {
  const maxLines = Math.max(100, options.maxTotalLinesPerDoc ?? DEFAULT_MAX_LINES_PER_DOC)
  const maxLcsCells = Math.max(10_000, options.maxLcsCells ?? DEFAULT_MAX_LCS_CELLS)

  const allLinesA = splitNormalizedLines(textA)
  const allLinesB = splitNormalizedLines(textB)

  const truncated = allLinesA.length > maxLines || allLinesB.length > maxLines
  const linesA = truncated ? allLinesA.slice(0, maxLines) : allLinesA
  const linesB = truncated ? allLinesB.slice(0, maxLines) : allLinesB
  const omittedLinesA = Math.max(0, allLinesA.length - linesA.length)
  const omittedLinesB = Math.max(0, allLinesB.length - linesB.length)

  // Trim common prefix
  let prefixLen = 0
  while (
    prefixLen < linesA.length &&
    prefixLen < linesB.length &&
    linesA[prefixLen] === linesB[prefixLen]
  ) {
    prefixLen += 1
  }

  // Trim common suffix
  let suffixLen = 0
  while (
    suffixLen < linesA.length - prefixLen &&
    suffixLen < linesB.length - prefixLen &&
    linesA[linesA.length - 1 - suffixLen] === linesB[linesB.length - 1 - suffixLen]
  ) {
    suffixLen += 1
  }

  const midA = linesA.slice(prefixLen, linesA.length - suffixLen)
  const midB = linesB.slice(prefixLen, linesB.length - suffixLen)

  const unifiedLines: UnifiedDiffLine[] = []

  // Emit common prefix
  for (let i = 0; i < prefixLen; i++) {
    unifiedLines.push({
      type: 'unchanged',
      text: linesA[i],
      lineA: i + 1,
      lineB: i + 1,
    })
  }

  let algorithm: 'lcs' | 'linear_fallback' = 'lcs'

  if (midA.length === 0 && midB.length === 0) {
    // Identical in middle
  } else if (midA.length === 0) {
    for (let j = 0; j < midB.length; j++) {
      unifiedLines.push({
        type: 'added',
        text: midB[j],
        lineA: null,
        lineB: prefixLen + j + 1,
      })
    }
  } else if (midB.length === 0) {
    for (let i = 0; i < midA.length; i++) {
      unifiedLines.push({
        type: 'removed',
        text: midA[i],
        lineA: prefixLen + i + 1,
        lineB: null,
      })
    }
  } else if (midA.length * midB.length <= maxLcsCells) {
    // Exact bottom-up LCS DP on middle slice
    const rows = midA.length
    const cols = midB.length
    const dp = new Int32Array((rows + 1) * (cols + 1))
    const stride = cols + 1

    for (let i = rows - 1; i >= 0; i--) {
      for (let j = cols - 1; j >= 0; j--) {
        if (midA[i] === midB[j]) {
          dp[i * stride + j] = dp[(i + 1) * stride + (j + 1)] + 1
        } else {
          const down = dp[(i + 1) * stride + j]
          const right = dp[i * stride + (j + 1)]
          dp[i * stride + j] = down >= right ? down : right
        }
      }
    }

    let i = 0
    let j = 0
    while (i < rows && j < cols) {
      if (midA[i] === midB[j]) {
        unifiedLines.push({
          type: 'unchanged',
          text: midA[i],
          lineA: prefixLen + i + 1,
          lineB: prefixLen + j + 1,
        })
        i += 1
        j += 1
      } else if (dp[(i + 1) * stride + j] >= dp[i * stride + (j + 1)]) {
        unifiedLines.push({
          type: 'removed',
          text: midA[i],
          lineA: prefixLen + i + 1,
          lineB: null,
        })
        i += 1
      } else {
        unifiedLines.push({
          type: 'added',
          text: midB[j],
          lineA: null,
          lineB: prefixLen + j + 1,
        })
        j += 1
      }
    }

    while (i < rows) {
      unifiedLines.push({
        type: 'removed',
        text: midA[i],
        lineA: prefixLen + i + 1,
        lineB: null,
      })
      i += 1
    }

    while (j < cols) {
      unifiedLines.push({
        type: 'added',
        text: midB[j],
        lineA: null,
        lineB: prefixLen + j + 1,
      })
      j += 1
    }
  } else {
    // Linear-time deterministic fallback for huge middle regions (prevents UI freeze)
    algorithm = 'linear_fallback'
    const nextOccurrencesInB = new Map<string, number[]>()
    for (let j = 0; j < midB.length; j++) {
      const list = nextOccurrencesInB.get(midB[j])
      if (list) list.push(j)
      else nextOccurrencesInB.set(midB[j], [j])
    }

    let i = 0
    let j = 0
    while (i < midA.length && j < midB.length) {
      if (midA[i] === midB[j]) {
        unifiedLines.push({
          type: 'unchanged',
          text: midA[i],
          lineA: prefixLen + i + 1,
          lineB: prefixLen + j + 1,
        })
        i += 1
        j += 1
        continue
      }

      const positions = nextOccurrencesInB.get(midA[i])
      const matchJ = positions?.find((pos) => pos >= j && pos - j <= 20)
      if (matchJ !== undefined) {
        while (j < matchJ) {
          unifiedLines.push({
            type: 'added',
            text: midB[j],
            lineA: null,
            lineB: prefixLen + j + 1,
          })
          j += 1
        }
      } else {
        unifiedLines.push({
          type: 'removed',
          text: midA[i],
          lineA: prefixLen + i + 1,
          lineB: null,
        })
        i += 1
      }
    }

    while (i < midA.length) {
      unifiedLines.push({
        type: 'removed',
        text: midA[i],
        lineA: prefixLen + i + 1,
        lineB: null,
      })
      i += 1
    }

    while (j < midB.length) {
      unifiedLines.push({
        type: 'added',
        text: midB[j],
        lineA: null,
        lineB: prefixLen + j + 1,
      })
      j += 1
    }
  }

  // Emit common suffix
  for (let s = 0; s < suffixLen; s++) {
    const idxA = linesA.length - suffixLen + s
    const idxB = linesB.length - suffixLen + s
    unifiedLines.push({
      type: 'unchanged',
      text: linesA[idxA],
      lineA: idxA + 1,
      lineB: idxB + 1,
    })
  }

  let addedCount = 0
  let removedCount = 0
  let unchangedCount = 0
  for (const line of unifiedLines) {
    if (line.type === 'added') addedCount += 1
    else if (line.type === 'removed') removedCount += 1
    else unchangedCount += 1
  }

  return {
    unifiedLines,
    sideBySideRows: buildSideBySideRows(unifiedLines),
    stats: {
      addedCount,
      removedCount,
      unchangedCount,
      totalLinesA: allLinesA.length,
      totalLinesB: allLinesB.length,
      truncated,
      omittedLinesA,
      omittedLinesB,
      algorithm,
    },
    normalizationNote: NORMALIZATION_NOTE,
  }
}
