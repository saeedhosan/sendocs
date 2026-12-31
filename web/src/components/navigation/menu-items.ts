export type MenuItemData = {
  label: string
  to: string
}

export const FOOTER_ITEMS: MenuItemData[] = [
  { label: 'AI apps', to: '/ai-apps' },
  { label: 'Terms', to: '/terms' },
  { label: 'Privacy', to: '/privacy' },
  { label: 'Contact', to: '/contact' },
]

/** Public site navigation shown in the guest header. Anchors point at landing sections. */
export const HEADER_ITEMS: MenuItemData[] = [
  { label: 'Features', to: '/#features' },
  { label: 'How it works', to: '/#how-it-works' },
  { label: 'Pricing', to: '/#pricing' },
  { label: 'Contact', to: '/contact' },
]
