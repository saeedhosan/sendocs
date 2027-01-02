// MUTATION_MIN sets the lowest score that passes, so it can be raised for one run.
const minimum = Number(process.env['MUTATION_MIN'] || 80)

/** @type {import('@stryker-mutator/api/core').PartialStrykerOptions} */
export default {
  testRunner: 'vitest',
  // One test run at a time, near 1 GB of memory, so a laptop stays usable.
  concurrency: 1,
  testRunnerNodeArgs: ['--max-old-space-size=768'],
  // Not the sandbox: changing it would remove its own memory limits.
  mutate: ['app/services/**/*.ts', '!app/services/sandbox.ts', 'app/actions/**/*.ts', 'app/support/encryption.ts'],
  testFiles: ['tests/**/!(sandbox).test.ts'],
  reporters: ['clear-text'],
  clearTextReporter: { allowColor: false, logTests: false },
  tempDirName: '/tmp/stryker',
  ignoreStatic: true,
  thresholds: { high: 100, low: minimum, break: minimum },
}
