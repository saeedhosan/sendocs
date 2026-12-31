import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { expect, it } from 'vitest'
import { FaqSection } from '@/features/landing/components/FaqSection'

// The API keeps a plain-text copy for AI apps (system_search_help). The web
// container holds only web/, so there the copy cannot be compared.
const copy = resolve(process.cwd(), '../api/resources/faq.json')

it.skipIf(!existsSync(copy))('says the same as the copy in the API', () => {
  render(
    <MemoryRouter>
      <FaqSection />
    </MemoryRouter>,
  )

  const shown = screen.getAllByRole('button').map((button) => ({
    question: button.textContent,
    answer: document.getElementById(button.getAttribute('aria-controls') ?? '')?.textContent,
  }))

  expect(shown).toEqual(JSON.parse(readFileSync(copy, 'utf8')))
})
