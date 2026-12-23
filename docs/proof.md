# Proof on a pull request

A worker that has evidence for its change saves it in one flat folder for its task, `data/<task-id>/proof/` in the home it works for: screenshots (`.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`), recordings (`.mp4`, `.webm`) and test output (`.txt`, `.log`, `.md`, `.json`).
The deck's Waiting on you page shows that folder on the task's ready pull request card, next to the pull request's CI checks, so a merge decision sees its evidence in place.

- GitHub checks show only the latest run of each check. At most 100 check entries, superseded reruns included, are read, and the card says when the list is incomplete.
- A repository that Radar does not list has no per-check results; the card says to open the pull request.
- Sub-folders, hidden files and links are ignored, and at most 50 files are listed; the card says when there are more.
- Images open full size in a new tab, recordings play in the card, text shows its first lines with an Open all link, and any other file is a download.
- A card with no files says so and names the folder.
- The deck only reads this folder; it never writes proof and merging is unchanged.

The folder sits beside the task's brief, report and `spec/`, which is why the deliverables registry (files sent to the captain, with no task link) is not used.
Producing proof is up to the worker; nothing generates it automatically.
