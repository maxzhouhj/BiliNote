import { createContext, useContext } from 'react'

export interface FormSnapshot {
  hasChanges: boolean
  save: () => void
}

export type NavigationGuard = () => FormSnapshot

export const NoteFormNavigationContext = createContext<{
  registerGuard: (guard: NavigationGuard) => () => void
  openSettings: (path: string) => void
} | null>(null)

export function useSettingsNavigation() {
  const context = useContext(NoteFormNavigationContext)
  if (!context) throw new Error('Settings navigation requires NoteFormNavigationProvider')
  return context.openSettings
}
