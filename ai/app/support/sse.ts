/**
 * One Server-Sent Event: an event name and a JSON data line.
 */
export interface ServerEvent {
  event: string
  data: unknown
}

/**
 * Format an event for a `text/event-stream` response. JSON never holds a
 * raw newline, so the data always fits on one line.
 */
export function formatEvent({ event, data }: ServerEvent): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
}

export const eventStreamHeaders = {
  'content-type': 'text/event-stream; charset=utf-8',
  'cache-control': 'no-cache',
  'x-accel-buffering': 'no',
  connection: 'keep-alive',
}
