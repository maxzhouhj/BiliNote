import { useContext, useEffect } from 'react'
import type { UseFormReturn } from 'react-hook-form'
import type { NoteFormValues } from '@/pages/HomePage/components/NoteForm'
import { useNoteFormStore } from '@/store/noteFormStore'
import { NoteFormNavigationContext } from '@/contexts/noteFormNavigationContext'

export const DEFAULT_NOTE_FORM_VALUES: NoteFormValues = {
  platform: 'bilibili',
  video_url: '',
  quality: 'medium',
  model_name: '',
  style: 'minimal',
  extras: '',
  screenshot: false,
  link: false,
  video_understanding: false,
  video_interval: 6,
  grid_size: [2, 2],
  format: [],
}

export function useNoteFormDraft(
  form: Pick<UseFormReturn<NoteFormValues>, 'reset' | 'watch' | 'getValues'>,
  taskId: string | null,
  taskValues?: Omit<Partial<NoteFormValues>, 'quality'> & { quality?: string }
) {
  const { reset, watch, getValues } = form
  const navigation = useContext(NoteFormNavigationContext)
  const registerGuard = navigation?.registerGuard
  const taskReady = taskId === null || taskValues !== undefined

  useEffect(() => {
    // IndexedDB task history can hydrate after the form mounts. Wait until the
    // selected task exists instead of saving empty defaults over its draft.
    if (!taskReady) return
    const key = taskId ?? 'new'
    const { drafts, saveDraft } = useNoteFormStore.getState()
    const quality = taskValues?.quality
    reset({
      ...DEFAULT_NOTE_FORM_VALUES,
      ...taskValues,
      quality: quality === 'fast' || quality === 'slow' ? quality : 'medium',
      ...drafts[key],
    })

    const baseline = JSON.stringify(getValues())
    const saveNewDraft = () => {
      if (taskId === null) saveDraft(key, getValues())
    }
    const subscription = watch(saveNewDraft)
    window.addEventListener('pagehide', saveNewDraft)
    const unregisterGuard = registerGuard?.(() => {
      const snapshot = structuredClone(getValues())
      return {
        hasChanges: taskId !== null && JSON.stringify(snapshot) !== baseline,
        save: () => saveDraft(key, snapshot),
      }
    })

    return () => {
      // New notes autosave on navigation too. Existing tasks are persisted only
      // by the settings confirmation; leaving must never implicitly save them.
      subscription.unsubscribe()
      window.removeEventListener('pagehide', saveNewDraft)
      unregisterGuard?.()
      saveNewDraft()
    }
    // A task's original payload may change after submission or polling. Restore
    // only when changing tasks, never over the user's in-progress edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taskId, taskReady, reset, watch, getValues, registerGuard])
}
