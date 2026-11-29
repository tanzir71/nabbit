"""Publish exact lossless Files captures; never resize or retouch app pixels."""
import hashlib
import json
from pathlib import Path
import sys
from PIL import Image

root = Path(__file__).resolve().parent.parent
check = '--check' in sys.argv
sources = {
    'island': 'progress/v2/M12/v75-files-top-a-screenshots.json',
    'drop': 'progress/v2/M12/v75-drop-pin-a-screenshots.json',
    'moved': 'progress/v2/M12/v75-moved-a-screenshots.json',
}
sha = lambda raw: hashlib.sha256(raw).hexdigest()
manifest = {'figma': {'desktop': '49:1150', 'mobile': '49:1665'}, 'captures': []}
for role, name in sources.items():
    report_path = root/name
    report = json.loads(report_path.read_text(encoding='utf-8'))
    assert report['isolatedContexts'] and report['mockedIpc'] and not report['osPreferencesChanged']
    capture, = [item for item in report['captures'] if item['theme'] == 'dark' and item['scale'] == 1.5]
    source = report_path.parent/capture['file']
    raw = source.read_bytes()
    assert len(raw) <= 300000 and sha(raw) == capture['sha256'] and capture['repeatMatches']
    assert capture['assertions']['accessibility']['violations'] == []
    with Image.open(source) as image:
        image.load()
        pixels = image.convert('RGBA')
    assert pixels.size == (capture['width'], capture['height'])
    destination = root/f'docs/assets/visuals/files-{role}@1.5x.webp'
    if not check:
        pixels.save(destination, 'WEBP', lossless=True, quality=100, method=6, exact=True)
    with Image.open(destination) as encoded:
        encoded.load()
        assert encoded.size == pixels.size and encoded.convert('RGBA').tobytes() == pixels.tobytes()
    assert destination.stat().st_size < 180000
    manifest['captures'].append({
        'role': role, 'file': destination.relative_to(root/'docs').as_posix(),
        'source': source.relative_to(root).as_posix(), 'sourceReport': name,
        'sourceSha256': sha(raw), 'sourceReportSha256': sha(report_path.read_bytes()),
        'sha256': sha(destination.read_bytes()), 'decodedRgbaSha256': sha(pixels.tobytes()),
        'width': pixels.width, 'height': pixels.height, 'scale': 1.5, 'bytes': destination.stat().st_size,
        'buildManifestSha256': report['buildManifestSha256'],
        'sourceType': 'Current compiled React Files UI, isolated Chromium with mocked Tauri IPC and synthetic local paths; exact repeated captures.',
        'encoding': 'Lossless WebP, exact RGBA; no resizing, retouching or reconstruction.',
    })
target = root/'docs/assets/files-capture.json'
if check:
    assert json.loads(target.read_text(encoding='utf-8')) == manifest
else:
    target.write_text(json.dumps(manifest, indent=2)+'\n', encoding='utf-8')
print('Verified three exact Files captures as lossless WebP')
