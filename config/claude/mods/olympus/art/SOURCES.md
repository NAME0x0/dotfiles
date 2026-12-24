# Sources of the busts

Both photos come from The Metropolitan Museum of Art's Open Access programme (CC0). The Met's image server refuses scripted downloads, so each file came from its Wikimedia Commons copy, which carries the same CC0 licence. Downloaded 2026-11-23 as 960-pixel copies. The photos stay in `E:\TOOLS\olympus-build\sources\` and are not part of this repository.

| Bust | Object | Photo | Licence | Conversion |
|---|---|---|---|---|
| Zeus (`zeus.json`) | Marble head of Zeus Ammon, Met 257864, https://www.metmuseum.org/art/collection/search/257864 | DP160856, right profile, https://commons.wikimedia.org/wiki/File:Marble_head_of_Zeus_Ammon_MET_DP160856.jpg | CC0 | `--align right --chroma 14 --crop 0,0,1,0.72 --volume 0.6 --gamma 1.1 --tones 5 --eye-at 830,410` |
| Athena (`athena.json`) | Marble head of Athena, Met 248642, https://www.metmuseum.org/art/collection/search/248642 | DP119215, right profile mirrored to face left, https://commons.wikimedia.org/wiki/File:Marble_head_of_Athena_MET_DP119215.jpg | CC0 | `--align left --mirror --chroma 14 --crop 0,0,1,0.82 --volume 0.6 --gamma 1.1 --tones 5 --eye-at 730,600` |

Each conversion also takes `--cols 62 --rows 62` (the defaults). To rebuild, run `python tools/ascii_bust.py <photo> --name <name> <options above> --source <object URL> --out art/<name>.json`.
