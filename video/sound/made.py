"""What the demo recording is made from, so the preview page can tell when it has to be made again.
The same is worked out by state() in tools/video-script.js; a test compares the two."""
import glob
import hashlib
import os

SOUNDS = ('.mp3', '.wav', '.flac', '.m4a', '.aif', '.aiff')


def folder(entry):
    """Where the reading of a line that is in use is kept."""
    return 'spare' if entry.get('reading') == 2 else 'voices'


def files(here, where, name):
    return [f for f in sorted(glob.glob(os.path.join(here, where, glob.escape(name) + '.*'))) if f.lower().endswith(SOUNDS)]


def made(here, scene):
    script = []
    for entry in scene['script']:
        row = {k: v for k, v in entry.items() if k != 'text'}
        if 'file' in entry:
            found = files(here, folder(entry), entry['file'])
            row['reading'] = entry.get('reading', 1)
            row['sound'] = ''
            if found:
                with open(found[0], 'rb') as f:
                    row['sound'] = hashlib.sha1(f.read()).hexdigest()[:12]
        script.append(row)
    return {'name': scene['name'], 'scene': scene['scene'], 'take': scene['take'],
            'people': [[p, v.get('track', '')] for p, v in scene['people'].items()], 'script': script}
