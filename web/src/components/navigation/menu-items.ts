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

/** Public site navigation shown in the guest header. Anchors point at landing sections. */
export const HEADER_ITEMS: MenuItemData[] = [
  { label: 'Features', to: '/#features' },
  { label: 'How it works', to: '/#how-it-works' },
  { label: 'AI apps', to: '/docs/mcp' },
  { label: 'Pricing', to: '/#pricing' },
  { label: 'Contact', to: '/contact' },
]
