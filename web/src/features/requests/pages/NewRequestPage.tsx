import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { PageHeader } from "@/components/PageHeader"
import { accountApi } from '@/features/account/api'
import { requestsApi } from '../api'
import { LinkReveal } from '../components/LinkReveal'
import { NewRequestForm } from '../components/NewRequestForm'
import type { CreatedRequest, CreateRequestInput } from '../types'

export function NewRequestPage() {
  const navigate = useNavigate()
  const [created, setCreated] = useState<CreatedRequest | null>(null)
  const [itemLimit, setItemLimit] = useState<number | undefined>()

  // The plan's item limit; the form keeps the Free limit if this fails, and
  // the API stays authoritative either way.
  useEffect(() => {
    const controller = new AbortController()

    accountApi
      .usage(controller.signal)
      .then((usage) => setItemLimit(usage.itemsPerRequestLimit))
      .catch(() => undefined)

    return () => controller.abort()
  }, [])

  async function handleCreate(input: CreateRequestInput) {
    const result = await requestsApi.create(input)
    setCreated(result)
  }

  function dismiss() {
    setCreated(null)
    navigate('/dashboard', { replace: true })
  }

  return (
    <div className="flex flex-col gap-6 mb-20">
      <PageHeader
        title="New document request"
        subtitle="Create a secure link so a client can upload the documents you need."
      />
      <NewRequestForm onSubmit={handleCreate} itemLimit={itemLimit} />
      <LinkReveal
        open={created !== null}
        link={created?.link ?? null}
        onClose={dismiss}
      />
    </div>
  )
}
