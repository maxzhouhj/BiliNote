# Form draft regression tests

Run from `BillNote_frontend/`:

```sh
npm exec --yes --package=vitest@3.2.4 --package=jsdom@26.1.0 -- vitest run tests/note-form-draft.test.tsx --globals --environment jsdom --config vite.config.ts
```

The runner is temporary; the application dependency files are unchanged.
Tests cover automatic new-note drafts, task-specific saved parameters, asynchronous
history hydration, and save/discard/cancel when navigating to settings.
