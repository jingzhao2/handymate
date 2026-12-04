# HandyMate Project Knowledge

One folder per project. When a coaching session starts, the backend loads the
selected project's folder into the agent's instructions, and the product manual
in it outranks the agent's generic knowledge.

## Layout

```
knowledge/
  current-project.txt      <- one line: the slug of the project to load
  <project-slug>/
    manual.md              <- the product manual, distilled to knowledge format
    manual-raw.txt         <- full extracted manual text (kept for reference)
    my-rules.md            <- Jing's checkpoints, safety gates, coaching prefs
    inventory.md           <- tools and materials for this job
```

## Selecting the project for a session

Either way works (env var wins):

- Set the `HANDYMATE_PROJECT` environment variable to the project slug, or
- Put the slug in `current-project.txt` in this folder, e.g.:

  ```
  delta-kahn-faucet
  ```

If neither is set, sessions run on generic instructions only.

## Adding a project

- **From a URL (in the app, or with curl):**
  `POST /api/projects/manual` with JSON `{ "url": "...", "projectName": "..." }`.
  The backend fetches the manual (a direct PDF link, or the installation-guide
  PDF linked from a product page), converts it to knowledge format with Gemini,
  and saves it as that project's `manual.md`. Posting again for the same
  project refreshes the manual.
- **By hand:** create the folder and drop the files in yourself. Every file is
  optional and editable — what is in `manual.md` is used as-is, so fix any
  conversion mistakes directly in the file.

`GET /api/projects` lists the project folders and which files each one has.

## File notes

- `manual.md` — product name/model, parts in the box, required tools,
  installation steps with exact specs, warnings, install-relevant specs,
  fresh-install troubleshooting. Distilled from the real manual.
- `my-rules.md` — how Jing wants to be coached on this job: hard checkpoints
  (stages where the agent must see a clear camera view before saying
  "continue"), safety gates, stop-and-call-a-plumber rules.
- `inventory.md` — tools and materials on hand for this project, so the agent
  works with what is actually there.
