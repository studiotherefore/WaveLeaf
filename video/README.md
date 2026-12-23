# The introduction video

The video is drawn by code, so any part of it can be changed and rendered again.

| To change | Edit | Then run |
|---|---|---|
| Any text: captions, end card, names of files and channels | the preview page (see below) | 3 |
| The script: words, delivery, pauses, loudness, and which reading of a line is used | the preview page, under Script | 3, after Update sound |
| When scenes happen | `timeline.js` | 2, 3 |
| The voices themselves, and the order of the lines | `sound/scene.json` and `sound/voices/` (see `sound/README.md`) | 1, 2, 3 |
| The interface shown in the video | WaveLeaf itself; it is drawn by its own code | 3 |

Run from the project folder, in this order:

1. `python3 video/sound/make-scene.py` mixes the demo recording.
2. `node tools/build-video-sound.js` makes the soundtrack and moves the scenes to fit.
3. `node tools/render-video.js` writes `video/out/waveleaf.mp4`, in about a minute.

## Changing the texts

Run `node tools/render-video.js --preview` and open the address it prints. Click a text, in the picture or in the list, and type. The video changes at once and every change is saved. Return finishes, Escape takes the change back. Then run step 3.

- Keep a caption to one short line. A long one is made smaller to fit, and so is a long name.
- An empty text shows nothing. An empty name shows the original name.
- The name WaveLeaf is drawn, not typed. The buttons and messages in the interface come from WaveLeaf itself.

## Changing the script

Under Script are all lines of the demo recording, also those the video doesn't use. Click one to open its settings.

- The words are also the subtitle, where the line is shown. Changing them doesn't change the voice: the line is marked until it has a new one. Capitals and punctuation alone don't count.
- To get new voices, ask Claude to make the marked lines, or put your own sound file in `sound/voices/` (see `sound/README.md`). The mark goes away by itself. "Keep this voice" removes it when the voice fits as it is.
- Delivery says how the line is spoken, for example `softly`. It counts for the next voice that is made.
- Every line has two readings. Click 1 or 2 to hear one and use it.
- After a change to a reading, pause or loudness, click Update sound under the video. It does steps 1 and 2, and the scenes move to fit.

## Where it is kept

The texts are kept in `text.json`, and the script in `sound/scene.json`. Both can also be edited by hand: change only the text on the right, between the quotes, and write a double quote as `\"`. An open preview page shows such changes too.
