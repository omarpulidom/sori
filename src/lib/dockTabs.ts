export const dockTabs = {
  index: {
    href: '/',
    label: 'Inicio',
    icon: 'home-outline',
  },
  library: {
    href: '/(tabs)/library',
    label: 'Biblioteca',
    icon: 'albums-outline',
  },
  search: {
    href: '/(tabs)/search',
    label: 'Buscar',
    icon: 'search-outline',
  },
} as const

export type DockTab = keyof typeof dockTabs

export const defaultDockTabOrder = Object.keys(dockTabs) as DockTab[]

export function normalizeDockTabOrder(value: unknown): DockTab[] {
  if (!Array.isArray(value)) return defaultDockTabOrder

  const order = new Set<DockTab>()
  for (const tab of value) {
    if (typeof tab === 'string' && Object.hasOwn(dockTabs, tab)) order.add(tab as DockTab)
  }
  for (const tab of defaultDockTabOrder) order.add(tab)
  return Array.from(order)
}
