import { useEffect } from 'react'
import { requestsApi } from '@/features/requests/api'
import type { RequestItem } from '@/features/requests/types'
import { ApiError } from '@/lib/api/client'
import { isPreparing } from '../status'

const FAST_INTERVAL_MS = 3_000
const SLOW_INTERVAL_MS = 15_000
/** About a minute at the fast pace; most files are ready well before. */
const FAST_ATTEMPTS = 20

/**
 * Refetch the request while any document is being prepared, so its row
 * updates without a reload. `onUpdate` must be stable.
 */
export function useQaStatusPolling(
  requestId: string,
  items: RequestItem[],
  onUpdate: (items: RequestItem[]) => void,
): void {
  // Polling restarts when this changes. A reply requested before a file started
  // is then dropped, as it would still carry that file's old status.
  const preparing = items
    .filter(({ document }) => isPreparing(document?.qaStatus ?? null))
    .map(({ id }) => id)
    .join()

  useEffect(() => {
    if (preparing === '') {
      return
    }

    const controller = new AbortController()
    let attempts = 0
    let timer: number

    function schedule() {
      timer = window.setTimeout(
        () => void poll(),
        attempts < FAST_ATTEMPTS ? FAST_INTERVAL_MS : SLOW_INTERVAL_MS,
      )
    }

    async function poll() {
      attempts += 1

      try {
        const latest = await requestsApi.get(requestId, controller.signal)

        if (!controller.signal.aborted) {
          onUpdate(latest.items)
        }
      } catch (error) {
        // The request or the session is gone, so later polls cannot succeed.
        if (error instanceof ApiError && (error.status === 404 || error.status === 401)) {
          return
        }
      }

      if (!controller.signal.aborted) {
        schedule()
      }
    }

    schedule()

    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [preparing, requestId, onUpdate])
}
