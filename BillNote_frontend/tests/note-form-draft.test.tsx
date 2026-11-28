import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { useForm } from 'react-hook-form'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { DEFAULT_NOTE_FORM_VALUES, useNoteFormDraft } from '../src/hooks/useNoteFormDraft'
import { useNoteFormStore } from '../src/store/noteFormStore'
import { NoteFormNavigationProvider } from '../src/contexts/NoteFormNavigation'
import { useSettingsNavigation } from '../src/contexts/noteFormNavigationContext'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

let form
let root
let container
let openSettings
let pathname

function Harness({ taskId = null, taskValues }) {
  form = useForm({ defaultValues: DEFAULT_NOTE_FORM_VALUES })
  useNoteFormDraft(form, taskId, taskValues)
  openSettings = useSettingsNavigation()
  pathname = useLocation().pathname
  return null
}

function render(props = {}) {
  act(() =>
    root.render(
      <MemoryRouter>
        <NoteFormNavigationProvider>
          <Harness {...props} />
        </NoteFormNavigationProvider>
      </MemoryRouter>
    )
  )
}

function clickDialogButton(label) {
  const button = [...document.querySelectorAll('[role="dialog"] button')].find(
    element => element.textContent === label
  )
  expect(button).toBeDefined()
  act(() => button.click())
}

beforeEach(() => {
  localStorage.clear()
  useNoteFormStore.setState({ drafts: {} })
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

test('restores every edited field after leaving for settings and returning', () => {
  render()
  const edited = {
    ...DEFAULT_NOTE_FORM_VALUES,
    video_url: 'https://www.bilibili.com/video/BV123',
    platform: 'youtube',
    model_name: 'saved-model',
    quality: 'slow',
    style: 'detailed',
    extras: '保留这个要求',
    screenshot: true,
    link: true,
    video_understanding: true,
    video_interval: 12,
    grid_size: [3, 4],
    format: ['link', 'screenshot'],
  }
  act(() => Object.entries(edited).forEach(([key, value]) => form.setValue(key, value)))
  act(() => root.unmount())
  root = createRoot(container)
  render()
  expect(form.getValues()).toEqual(edited)

  const persisted = JSON.parse(localStorage.getItem('bilinote-note-form-drafts'))
  expect(persisted.state.drafts.new).toEqual(edited)
})

test('latest edits beat a historical task payload, including after model-list rerenders', () => {
  const taskValues = { ...DEFAULT_NOTE_FORM_VALUES, extras: 'original', model_name: 'model-a' }
  render({ taskId: 'task-a', taskValues })
  act(() => form.setValue('extras', 'edited immediately before settings'))
  render({ taskId: 'task-a', taskValues: { ...taskValues, extras: 'server update' } })
  expect(form.getValues('extras')).toBe('edited immediately before settings')
  expect(useNoteFormStore.getState().drafts['task-a']).toBeUndefined()

  act(() => openSettings('/settings/model'))
  expect(pathname).toBe('/')
  clickDialogButton('保存并前往设置')
  expect(pathname).toBe('/settings/model')

  act(() => root.unmount())
  root = createRoot(container)
  render({ taskId: 'task-a', taskValues })
  expect(form.getValues('extras')).toBe('edited immediately before settings')
})

test('switching tasks keeps each task and the new-note draft separate', () => {
  render()
  act(() => form.setValue('extras', 'new note draft'))
  render({ taskId: 'task-a', taskValues: { ...DEFAULT_NOTE_FORM_VALUES, extras: 'task A' } })
  act(() => form.setValue('extras', 'edited A'))
  act(() => openSettings('/settings'))
  clickDialogButton('保存并前往设置')
  render({ taskId: 'task-b', taskValues: { ...DEFAULT_NOTE_FORM_VALUES, extras: 'task B' } })
  expect(form.getValues('extras')).toBe('task B')
  render({ taskId: 'task-a', taskValues: { ...DEFAULT_NOTE_FORM_VALUES, extras: 'task A' } })
  expect(form.getValues('extras')).toBe('edited A')
  render()
  expect(form.getValues('extras')).toBe('new note draft')
})

test('waits for asynchronous task history and preserves a cached draft on hydration', () => {
  useNoteFormStore
    .getState()
    .saveDraft('task-a', { ...DEFAULT_NOTE_FORM_VALUES, extras: 'saved edit' })
  render({ taskId: 'task-a' })
  expect(useNoteFormStore.getState().drafts['task-a'].extras).toBe('saved edit')
  render({ taskId: 'task-a', taskValues: { ...DEFAULT_NOTE_FORM_VALUES, extras: 'original' } })
  expect(form.getValues('extras')).toBe('saved edit')
})

test('pagehide captures the current form snapshot, including empty and false values', () => {
  render()
  act(() => {
    form.setValue('extras', '')
    form.setValue('screenshot', false)
    form.setValue('format', [])
    window.dispatchEvent(new Event('pagehide'))
  })
  expect(useNoteFormStore.getState().drafts.new).toEqual(form.getValues())
})

test('discarding task edits navigates without replacing previously saved parameters', () => {
  const saved = { ...DEFAULT_NOTE_FORM_VALUES, extras: 'previously saved' }
  useNoteFormStore.getState().saveDraft('task-a', saved)
  render({ taskId: 'task-a', taskValues: DEFAULT_NOTE_FORM_VALUES })
  act(() => form.setValue('extras', 'discard this edit'))
  act(() => openSettings('/settings'))
  clickDialogButton('不保存并前往设置')
  expect(pathname).toBe('/settings')
  expect(useNoteFormStore.getState().drafts['task-a']).toEqual(saved)
  act(() => root.unmount())
  root = createRoot(container)
  render({ taskId: 'task-a', taskValues: DEFAULT_NOTE_FORM_VALUES })
  expect(form.getValues('extras')).toBe('previously saved')
})

test('cancelling stays on the form with the unsaved edits intact', () => {
  render({ taskId: 'task-a', taskValues: DEFAULT_NOTE_FORM_VALUES })
  act(() => form.setValue('extras', 'keep editing'))
  act(() => openSettings('/settings'))
  clickDialogButton('取消')
  expect(pathname).toBe('/')
  expect(form.getValues('extras')).toBe('keep editing')
  expect(useNoteFormStore.getState().drafts['task-a']).toBeUndefined()
})

test('new-note drafts and unchanged tasks reach settings without prompting', () => {
  render()
  act(() => form.setValue('extras', 'automatic draft'))
  act(() => openSettings('/settings'))
  expect(pathname).toBe('/settings')
  expect(document.querySelector('[role="dialog"]')).toBeNull()
  expect(useNoteFormStore.getState().drafts.new.extras).toBe('automatic draft')

  render({ taskId: 'task-a', taskValues: DEFAULT_NOTE_FORM_VALUES })
  act(() => openSettings('/settings/model'))
  expect(pathname).toBe('/settings/model')
  expect(document.querySelector('[role="dialog"]')).toBeNull()
})

test('saving uses the parameters at the settings click rather than later updates', () => {
  render({ taskId: 'task-a', taskValues: DEFAULT_NOTE_FORM_VALUES })
  act(() => form.setValue('extras', 'snapshot at click'))
  act(() => openSettings('/settings/transcriber'))
  act(() => form.setValue('extras', 'later async change'))
  clickDialogButton('保存并前往设置')
  expect(useNoteFormStore.getState().drafts['task-a'].extras).toBe('snapshot at click')
})
