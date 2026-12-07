# NC Toolpath Studio

**Version 1.1 Beta** 

NC Toolpath Studio is a browser-based tool for reading postprocessed NC programs. It shows the toolpath coloured by feed rate, spindle speed and derived parameters, and reports where the nominal machining time is spent. It reads programs from several postprocessors and controllers into one common, source-traceable representation, so you can compare them side by side.

**Live app:** https://radupetruse.github.io/nc-toolpath-studio/

## Features

- **Dialects:** ISO/Fanuc-style programs (Fanuc, Haas, Mazak, Heidenhain DIN/ISO, MAHO 432), SINUMERIK 840D (`CR=`, `AC()/IC()`, `MCALL CYCLE8x`) and Heidenhain Klartext. The dialect is detected automatically, or you can select it manually.
- **Modal state:** the effective feed, spindle speed, tool and motion type are tracked for every segment. Each segment links back to the NC block that produced it.
- **Colouring:** the 3D view colours the toolpath by feed, spindle speed, feed per tooth, cutting speed, motion type or tool.
- **Analysis:**
  - path lengths and nominal feed times (L/F, with analytic arc lengths) per tool and per feed group;
  - a time concentration index that compares a group's share of feed time with its share of path length.
- **Checks:** feed moves with the spindle stopped, unit-code and magnitude mismatches, inconsistent arc definitions, missing feeds.
- **Editing:** scale, replace or limit F and S words in the whole program, in selected lines or for one tool. The program is reinterpreted immediately, and you can undo changes and export the result.
- **Add milling job (new in 1.1):** estimates the machining time of a feature from its geometry, the tool and the cutting data, before any CAM programming: facing, closed and open pockets, profile contouring, grooves and slots, circular pockets, and hole patterns (drilling, peck, chip-breaking, tapping, reaming). The time is split into cutting, entry, finishing, air and rapid moves; the implied toolpath can be shown in the 3D viewer, and several features can be collected into a job with a total time. The toolpaths are idealised (straight links, no acceleration), so expect differences from CAM-generated programs. The G-code generated here is for visualisation only.

The app is a single HTML file with no server and no installation. Your NC files are processed locally in the browser and are never uploaded.

## Repository contents

| Path | Contents |
|---|---|
| `index.html` | The built app. Open it in any modern browser, or use the GitHub Pages link. |
| `src/` | Source code: `parser.js` (interpreters), `app.js` (interface and 3D view), `samples.js` (built-in examples), `template.html`, `build.py` |
| `examples/catia_v5_case_study/` | One CATIA V5 milling process postprocessed for Fanuc, Haas, Mazak, SINUMERIK 840D and Heidenhain ISO |
| `tools/nc_reference_interpreter.py` | Independent Python interpreter used to cross-check the app on the case study |
| `tools/reference_output_catia_v5_case_study.txt` | Output of the reference interpreter on the example programs |

## Usage

1. Open `index.html`, or the live app.
2. Drag an NC file onto the window, or use **Open**.
3. Choose what to colour by and inspect the analysis panel.
4. Click a segment to jump to its block in the editor, or select lines to highlight them in 3D.

To rebuild `index.html` after changing the sources:

```
python src/build.py
```

To run the reference interpreter (Python 3, standard library only):

```
python tools/nc_reference_interpreter.py examples/catia_v5_case_study
```

## Limitations (v1.0 Beta)

- Times are nominal (path length / programmed feed). They ignore acceleration, look-ahead and tool changes, so they are not cycle times.
- Cutter-radius and tool-length compensation, work offsets, subprograms, macros, parametric programming and rotary axes are not interpreted, or are interpreted only partly.
- Drilling cycles are shown approximately.
- The correct interpretation can depend on machine settings that are not in the program, such as units, the default plane and diameter programming.

**Safety note.** NC Toolpath Studio visualises and analyses NC code. It is not a machine simulator or a verification tool. Do not use it to decide that a program is safe to run on a machine.

## How to cite

NC Toolpath Studio is free to use, modify and share under the MIT License. **If you use it, or results obtained with it, in a publication, thesis, report or presentation, please cite it.** GitHub's *Cite this repository* button gives the reference in APA and BibTeX format.

> Petruse, R.E. (2026). *NC Toolpath Studio* (Version 1.1 Beta) [Computer software]. Lucian Blaga University of Sibiu. https://github.com/radupetruse/nc-toolpath-studio

Article: *[to be added on publication]*

## Use of AI

The software was developed with Claude (Anthropic; model Claude Opus 5.5, November 2026). Claude was used to write the interpreters, the interface and the reference interpreter, and to run the case-study computations. The algorithms are deterministic and do not call a language model at run time. The authors reviewed and tested the code and are responsible for it.

## Licence

MIT. See [LICENSE](LICENSE).

## Contact

Radu Emanuil Petruse, Lucian Blaga University of Sibiu, Faculty of Engineering: *[radu.petruse@ulbsibiu.ro]*
