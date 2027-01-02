import { AxeBuilder } from '@axe-core/playwright'
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

/**
 * Fails when axe finds a serious or critical accessibility problem in what the
 * page shows now. Call it once the screen has settled.
 */
export async function expectAccessible(page: Page): Promise<void> {
  // Half-faded text would be measured at the wrong contrast.
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((animation) => animation.effect?.getComputedTiming().endTime !== Infinity)
        .map((animation) => animation.finished.catch(() => undefined)),
    ),
  )

  const { violations } = await new AxeBuilder({ page }).analyze()

  const blocking = violations
    .filter(({ impact }) => impact === 'serious' || impact === 'critical')
    .map(({ id, help, nodes }) => ({ id, help, elements: nodes.map(({ html, failureSummary }) => ({ html, failureSummary })) }))

  expect(blocking).toEqual([])
}
