# Repository Guidelines

## Required Agent Documentation Loading

Before implementation, read `.agent.md`, then `.agent/README.md`, then the feature documents linked there that relate to the task. On first entry or cross-module work, also read `.agent/features/project-overview.md`. These are mandatory file reads, not automatic Markdown imports. After adding a feature, update or add its document under `.agent/features/` and update `.agent/README.md` in the same delivery. Keep existing feature docs synchronized with behavior, interfaces, configuration, paths, tests, and limitations. Never include credentials or claim live verification from static checks alone. See `.agent.md` for the complete maintenance contract.

## Project Structure & Module Organization

- `backend/`: Python 3.11/FastAPI. `main.py` starts the API; `app/routers/` defines endpoints, `services/` coordinates workflows, `downloaders/` and `transcriber/` implement platform adapters, and `db/` contains persistence code. Tests live in `backend/tests/`.
- `BillNote_frontend/`: React 19/TypeScript/Vite application. UI source is in `src/`, assets in `public/` and `src/assets/`, and Tauri packaging in `src-tauri/`.
- `BillNote_extension/`: Vue 3 browser extension, with unit tests under `src/` and Playwright scenarios in `e2e/`.
- `scripts/`: Windows launch and process-cleanup utilities. `doc/` contains documentation and images; `.github/` contains workflows and contribution templates.

## Build, Test, and Development Commands

Use Python 3.11, Node.js 20+, and pnpm 9. Run workspace commands from their respective directories.

- Backend: `python -m pip install -r requirements.txt`, then `python main.py` starts port 8483. Install pytest separately; `python -m pytest tests/` runs backend tests.
- Frontend: `pnpm install --frozen-lockfile`, then `pnpm dev` starts port 3015. `pnpm build` creates production assets; `pnpm lint` checks style; `pnpm exec tsc -b` checks TypeScript.
- Extension: `pnpm dev` watches sources; `pnpm build`, `pnpm typecheck`, `pnpm test --run`, and `pnpm test:e2e` cover build, types, unit tests, and browser tests.
- Windows: root `run.bat` launches both services. `powershell -File scripts/Test-ProcessCleanup.ps1` verifies descendant-process cleanup.

## Coding Style & Naming Conventions

Use four-space Python indentation, `snake_case` functions/modules, and `PascalCase` classes. Follow surrounding code. Frontend Prettier specifies two spaces, single quotes, no semicolons, and 100-column lines; preserve Tailwind sorting. Use existing ESLint configurations, `PascalCase` components, and `use`-prefixed React hooks.

## Testing Guidelines

Name Python tests `test_*.py`; extension tests use `*.test.ts` or `*.spec.ts`. Add focused regression tests for changed behavior and mock external downloads/model APIs. No numeric coverage threshold is configured. Validate changed Python files with `python -m py_compile <file>`; run relevant tests, type checks, and builds before review.

## Commit & Pull Request Guidelines

History follows Conventional Commits, for example `fix(bilibili): preserve retry budget`. Use descriptive scopes and short subjects. Follow `CONTRIBUTING.md`: ordinary PRs target `develop`; release/hotfix changes follow its branch workflow. Complete the PR template with motivation, linked issues, changes, validation, regression risks, and deployment dependencies. Include screenshots or recordings for UI changes; exclude unrelated workspace changes.

## Configuration & Runtime Data

Copy `.env.example` to `.env`; never commit credentials, cookies, runtime data, or binaries. Keep the backend working directory stable. Consult `doc/本地启动与缓存路径.md` before changing cache paths; preserve existing notes, models, databases, and browser state during debugging.
