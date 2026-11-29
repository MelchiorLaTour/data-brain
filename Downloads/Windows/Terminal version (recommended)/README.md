# DataBrain: Terminal version (recommended), Windows

DataBrain runs on Windows inside **WSL 2** (Windows Subsystem for Linux, the
Ubuntu that ships with Windows). The engine is shared with macOS and lives in
the Mac version folder,
[Downloads/Mac/Terminal version (recommended)](../../Mac/Terminal%20version%20%28recommended%29); it detects Linux by itself.
This folder holds the Windows installer, launcher and tests.

## Download and install

1. Open **PowerShell** and run `wsl --install`, then restart the computer.
   Open **Ubuntu** from the Start menu.
2. In Ubuntu, install the tools DataBrain needs:

   ```bash
   sudo apt update
   sudo apt install -y git python3 ripgrep sqlite3 jq pandoc poppler-utils
   ```

3. Download DataBrain inside Ubuntu (not into a Windows folder) and install it:

   ```bash
   git clone https://github.com/MelchiorLaTour/data-brain.git ~/data-brain
   cd ~/data-brain/"Downloads/Windows/Terminal version (recommended)"
   bash install-wsl.sh
   ```

Then open Claude Code (or your AI) in the engine folder,
`~/data-brain/Downloads/Mac/Terminal version (recommended)`, and say "run INSTALL.md".
For its two Windows-specific steps:

- **Doctrine (step 2):** import the copy at the top of the clone,
  `~/data-brain/DOCTRINE.md` (from Claude Code for Windows:
  `@\\wsl.localhost\Ubuntu\home\<you>\data-brain\DOCTRINE.md`; the installer
  prints the exact path). The engine folder's own path has spaces, which break
  that import over `\\wsl.localhost`.
- **Startup digest (step 3):** `bash bin/register-digest-hook.sh` from the engine
  folder sets it up in Claude Code for Windows (and in Ubuntu's Claude, if you
  have one there).

Your notes can stay in Windows folders: Ubuntu sees `C:\Users\you\Documents`
as `/mnt/c/Users/you/Documents`. Keep DataBrain itself and its `moc/` search
data inside Ubuntu, as in step 3.

## Update an older copy

Works from any earlier version, including copies from before the `Downloads`
folder existed. Your index carries over (nothing is re-indexed), your own edits
(folders in `canon.sh`, room names in `label-by-path.sh`, anything else you
changed) are kept, and the startup hook is repointed, in Ubuntu and in Windows'
own Claude settings. If anything fails, the copy is left exactly as it was.

In Ubuntu, from your DataBrain folder (for example `~/data-brain`):

```bash
git fetch origin
git show "origin/main:Downloads/Windows/Terminal version (recommended)/update-wsl.sh" > /tmp/databrain-update.sh
bash /tmp/databrain-update.sh
```

It ends with a short report. **If you are an AI running this for someone:**
read the report and:

- **Under "AI instructions that still use old paths":** edit each listed line in
  your own instruction file to the new paths printed under it. The engine
  scripts no longer need `windows/shims`.
- **Under "NEEDS A LOOK":** fix each item, and remove any `.yours` file once its
  edits are in the real file.
- **If it says "UPDATE STOPPED":** nothing changed. Tell the person what git
  said.

## Daily use

From this folder, `bash data-brain-wsl.sh fts "project notes" 5`, or call the
engine directly: `bash ../../Mac/"Terminal version (recommended)"/bin/fts.sh "project notes" 5`.

`pandoc` and `poppler-utils` let DataBrain read the text inside Word files and
PDFs; without them only file names get indexed. `jq` is needed by
the engine's `bin/register-digest-hook.sh`, which sets a 30-second startup limit on
WSL because a cold WSL start takes several seconds.

## Current limits

- **OneDrive online-only files are not protected yet.** On a Mac, DataBrain
  skips iCloud files that are only in the cloud. Nothing does that for OneDrive
  "Files On-Demand" yet, so indexing a OneDrive folder may download them. Set
  the folder to "Always keep on this device" first, or index a local folder.
- **No nightly refresh.** Run `bash data-brain-wsl.sh refresh` yourself for now.
- **Huge PDFs:** the Mac uses Spotlight's page count to index very long PDFs
  by name only; on Windows only the file-size limit applies.

## Tests

`python3 -m unittest discover -s tests -v` (Linux / WSL). GitHub runs
them on Ubuntu for every change.
