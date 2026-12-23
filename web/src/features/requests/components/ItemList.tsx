import { ItemRow } from './ItemRow'
import type { QaStatus, RequestItem } from '../types'

export type ItemListProps = {
  requestId: string
  items: RequestItem[]
  onQaStatusChange: (documentId: string, qaStatus: QaStatus) => void
  onOpenChat: () => void
  onDeleteDocument: (item: RequestItem) => void
  onDownloadDocument: (item: RequestItem) => void
}

export function ItemList({
  requestId,
  items,
  onQaStatusChange,
  onOpenChat,
  onDeleteDocument,
  onDownloadDocument,
}: ItemListProps) {
  return (
    <ul className="overflow-hidden border border-border rounded-[10px] bg-surface list-none">
      {items.map((item) => (
        <ItemRow
          key={item.id}
          requestId={requestId}
          item={item}
          onQaStatusChange={onQaStatusChange}
          onOpenChat={onOpenChat}
          onDelete={onDeleteDocument}
          onDownload={onDownloadDocument}
        />
      ))}
    </ul>
  )
}
