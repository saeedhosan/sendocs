import { LayoutGrid, Mail, Plug, Tag, Workflow, type LucideIcon } from 'lucide-react'

export type MenuItemData = {
  label: string
  to: string
}

export const FOOTER_ITEMS: MenuItemData[] = [
  { label: 'Terms', to: '/terms' },
  { label: 'Privacy', to: '/privacy' },
  { label: 'Contact', to: '/contact' },
]

/** The footer of the public site. Clients do not see it: their portal never mentions AI. */
export const PUBLIC_FOOTER_ITEMS: MenuItemData[] = [
  { label: 'AI apps', to: '/docs/mcp' },
  ...FOOTER_ITEMS,
]

export type HeaderItemData = MenuItemData & { icon: LucideIcon }

/** Public site navigation shown in the guest header. Anchors point at landing sections. */
export const HEADER_ITEMS: HeaderItemData[] = [
  { label: 'Features', to: '/#features', icon: LayoutGrid },
  { label: 'How it works', to: '/#how-it-works', icon: Workflow },
  { label: 'AI apps', to: '/docs/mcp', icon: Plug },
  { label: 'Pricing', to: '/#pricing', icon: Tag },
  { label: 'Contact', to: '/contact', icon: Mail },
]
