// Startup file for the AI service on cPanel (Setup Node.js App, Passenger).
// Passenger loads this file itself, so `import.meta.main` in
// bootstrap/app.ts is false and `--env-file` is not passed. This file loads
// .env from the app root, then starts the compiled service.
// The deploy workflow ships production packages in dist/node_modules,
// because CloudLinux keeps the app root's node_modules for its own use.
const path = require('node:path')

process.loadEnvFile(path.join(__dirname, '.env'))

;(async () => {
  const { buildApp, loggerOptions } = await import('./dist/bootstrap/app.js')
  const { startServer } = await import('./dist/app/foundation/server.js')
  const { default: appConfig } = await import('./dist/config/app.js')

  await startServer(buildApp({ logger: loggerOptions }), appConfig)
})().catch((error) => {
  console.error('AI service failed to start:', error instanceof Error ? error.message : 'unknown error')
  process.exit(1)
})
