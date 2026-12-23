import { ItemRow } from './ItemRow'
import type { RequestItem } from '../types'

export type ItemListProps = {
  items: RequestItem[]
  /** The item whose Ask AI request is in flight. */
  enablingItemId: string | null
  onOpen: (item: RequestItem) => void
  onAsk: (item: RequestItem) => void
  onDeleteDocument: (item: RequestItem) => void
  onDownloadDocument: (item: RequestItem) => void
}

export function ItemList({
  items,
  enablingItemId,
  onOpen,
  onAsk,
  onDeleteDocument,
  onDownloadDocument,
}: ItemListProps) {
  return (
    <ul className="overflow-hidden border border-border rounded-[10px] bg-surface list-none">
      {items.map((item) => (
        <ItemRow
          key={item.id}
          item={item}
          enabling={enablingItemId === item.id}
          onOpen={onOpen}
          onAsk={onAsk}
          onDelete={onDeleteDocument}
          onDownload={onDownloadDocument}
        />
      ))}
    </ul>
  )
}
