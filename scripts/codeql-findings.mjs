// Print each CodeQL finding in the given result files, and fail if there is one.
import { readFileSync } from 'node:fs'

const findings = process.argv.slice(2).flatMap((file) =>
  JSON.parse(readFileSync(file, 'utf8')).runs.flatMap((run) => run.results),
)

for (const { ruleId, message, locations } of findings) {
  const { artifactLocation, region } = locations[0].physicalLocation
  console.log(`${artifactLocation.uri}:${region.startLine} ${ruleId}\n  ${message.text}`)
}

console.log(`${findings.length} findings`)
process.exit(findings.length > 0 ? 1 : 0)
