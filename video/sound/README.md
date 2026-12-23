# The demo recording

A made-up field recording for the introduction video. `scene.json` is the script; `voices/` holds one sound file per line.

The sound files (`voices/`, `spare/` and `sounds/`) are not in the repository, because ElevenLabs' terms don't allow separate sound files to be published. To make the recording from a fresh copy, put your own files there under the names in `scene.json`, and `birds`, `wind`, `footsteps` and `jacket` in `sounds/`.

After any change, run this from the project folder:

```bash
python3 video/sound/make-scene.py
```

It writes the multitrack recording and a stereo listening mix to `video/out/`, and prints when each line starts.

To bring the change into the video, run these too. The scenes move to fit the new times:

```bash
node tools/build-video-sound.js
```

```bash
node tools/render-video.js
```

## Change a line

1. Change its `text` in `scene.json`, or in the preview page. The sound comes from the file; the text is shown as a subtitle while the line is heard in the video.
2. Make the new line, in ElevenLabs or with any recorder.
3. Save it in `voices/` under the same name, for example `06 Ana.mp3`, in place of the old file. Silence around it doesn't matter.
4. Run the command. Later lines move to fit.

The second reading of every line is in `spare/`. `"reading": 2` in a line of `scene.json` uses it; the preview page has buttons for this.

`said.json` notes which words each sound file says, so the preview page can mark a line whose words have changed. It is written by itself: a new file is taken to say what the script says then, so change the words first.

## Change a voice

Make each of that person's lines with the new voice, replace their files, and write the new voice under `people`.

## Change the timing or loudness

In `scene.json`, `pause` is the silence before a line in seconds, and `level` is its loudness (-15 is louder than -18).

## Add or remove a line or a person

- Add or delete a row in `script`. The file name is a number and the person's name: `06b Ben`.
- A new person goes under `people`. With a `track` they get their own microphone track; without one they stand further off, like the mixer.
- `"range": "start"` and `"range": "end"` mark the part the video selects.
- `{ "sound": "leaves", "pause": 5.5 }` leaves 5.5 seconds in which nobody speaks. The video needs about that much after the last line, for its last scenes.
- `"video": "listen"` marks the line heard through one person's own microphone, and `"video": "compare"` the line heard through the room microphones.

## In ElevenLabs

Everything is in one flow: https://elevenlabs.io/app/flows/ZMgWEbeimQ7Z3hsXJenp (only for the owner's account). Each person's box holds all their lines, so to redo one line, keep only that line in the text. A run costs about half a credit per character. Nothing done there reaches this folder until the file is downloaded.
