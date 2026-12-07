"""Build the single-file app: inlines parser.js, samples.js and app.js into template.html.
Usage (from the repository root):  python src/build.py   ->  writes index.html
"""
import os
here = os.path.dirname(os.path.abspath(__file__))
t = open(os.path.join(here, 'template.html'), encoding='utf-8').read()
for key, f in [('PARSER', 'parser.js'), ('SAMPLES', 'samples.js'), ('FEATURES', 'features.js'), ('APP', 'app.js'), ('FEATUI', 'featui.js')]:
    s = open(os.path.join(here, f), encoding='utf-8').read()
    s = s.replace("if (typeof module !== 'undefined') module.exports = NC;", "")
    s = s.replace("if (typeof module !== 'undefined') module.exports = SAMPLES;", "")
    s = s.replace("if (typeof module !== 'undefined') module.exports = FEAT;", "")
    t = t.replace('/*@@%s@@*/' % key, s)
out = os.path.join(os.path.dirname(here), 'index.html')
open(out, 'w', encoding='utf-8').write(t)
print('wrote', out, len(t), 'bytes')
