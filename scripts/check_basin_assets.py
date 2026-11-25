"""Verify the complete static basin package against its pinned release digest."""
import hashlib
import json
from pathlib import Path


def asset_receipt(folder):
    digest = hashlib.sha256()
    files = sorted(folder.glob('*.js'), key=lambda f: f.name)
    for asset in files:
        with asset.open('rb') as stream:
            file_digest = hashlib.file_digest(stream,'sha256').hexdigest()
        digest.update((file_digest+'  '+asset.name+'\n').encode('ascii'))
    return {'files': len(files), 'sha256': digest.hexdigest()}


if __name__ == '__main__':
    root = Path(__file__).resolve().parents[1]
    expected = json.loads((root/'data/global-basin-edition.json').read_bytes())['assets']
    actual = asset_receipt(root/'basins/v1')
    if actual != expected:
        raise SystemExit('The basin asset package differs from the pinned edition: '+str(actual))
    print(f"Verified {actual['files']} basin index and geometry files: {actual['sha256']}")
