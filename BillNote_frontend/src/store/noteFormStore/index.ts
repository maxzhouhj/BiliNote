import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { NoteFormValues } from '@/pages/HomePage/components/NoteForm'

interface NoteFormStore {
  drafts: Record<string, Partial<NoteFormValues>>
  saveDraft: (key: string, values: NoteFormValues) => void
}

export const useNoteFormStore = create<NoteFormStore>()(
  persist(
    set => ({
      drafts: {},
      saveDraft: (key, values) =>
        set(state => ({
          drafts: { ...state.drafts, [key]: structuredClone(values) },
        })),
    }),
    { name: 'bilinote-note-form-drafts' }
  )
)
