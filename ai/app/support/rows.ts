/**
 * Turn table rows into "header: value" lines, so a chunk keeps the
 * meaning of its cells without the header row. Empty cells are skipped.
 */
export function labelRows(rows: string[][]): string {
  const [header = [], ...body] = rows

  return body
    .map((cells) =>
      cells
        .map((cell, index) => [header[index]?.trim() || `Column ${String(index + 1)}`, cell.trim()] as const)
        .filter(([, value]) => value !== '')
        .map(([name, value]) => `${name}: ${value}`)
        .join('; '),
    )
    .filter((line) => line !== '')
    .join('\n')
}
