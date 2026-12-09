"""Assemble the offline-capable, single-page experiment without a JS build tool."""
from pathlib import Path
root = Path(__file__).resolve().parent
src = root / 'src'
page = (src / 'page.html').read_text()
for tag, name in [('STYLES', 'style.css'), ('ENGINE', 'engine.js'), ('DEFAULT', 'default.json'), ('UI', 'ui.js')]:
    page = page.replace(f'/*__{tag}__*/', (src / name).read_text())
(root / 'dist').mkdir(exist_ok=True)
(root / 'dist/index.html').write_text(page)

# The ZIP opens locally or can be deployed at the root of a static web host.
from zipfile import ZipFile, ZIP_DEFLATED
with ZipFile(root / 'dist/reflow-lab.zip', 'w', ZIP_DEFLATED) as archive:
    archive.writestr('index.html', page)
    for file in [root / 'README.md', root / 'build.py', *sorted(src.iterdir())]:
        if file.is_file():
            archive.write(file, file.relative_to(root))
