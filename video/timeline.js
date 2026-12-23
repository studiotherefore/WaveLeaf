// When everything happens in the video, in seconds from its start. The lengths follow the demo
// recording (FOREST in forest.js), so a changed script or voice moves the scenes to fit.
// Used by the scenes (features.js) and by the soundtrack (tools/build-video-sound.js).
var CUT = (function (rec) {
  function marked(what) {
    for (var i = 0; i < rec.lines.length; i++) if (rec.lines[i].video === what) return rec.lines[i];
    throw new Error('No line in scene.json has "video": "' + what + '".');
  }
  // The recording arrives over the drop box and waits there, so that the caption can be read before it drops.
  var c = { opening: 0, arrive: 9.2, drop: 10 };
  c.loaded = c.drop + 0.2; c.grow = c.drop + 3.45; c.grown = c.grow + 1.5;
  var a = marked('listen'), b = marked('compare');

  // Listen: a click on her own microphone. It plays until the next click.
  c.listen = c.grown + 0.7; c.listenFrom = a.from - 0.15;
  // Compare: the same voice through the room microphones. A second click stops it.
  c.compare = c.listen + (a.to - c.listenFrom) + 0.7; c.compareFrom = b.from - 0.15;
  c.stop = c.compare + (b.to - c.compareFrom) + 1.0;
  // Choose a range: press, drag, release.
  c.press = c.stop + 1.0; c.release = c.press + 2.4;
  // The rows sink back into the interface, and the button is clicked.
  c.sink = c.release + 0.6; c.sunk = c.sink + 1.4;
  c.click = c.sunk + 0.85;
  // The tracks fly out one by one, then take the whole frame.
  c.fly = c.click + 0.75; c.flyEach = 0.42; c.flyLen = 0.85;
  c.landed = c.fly + 3 * c.flyEach + c.flyLen;
  c.settle = c.landed + 0.45; c.settled = c.settle + 1.0;
  // Everything plays together from the start of the range, and goes on under the last scenes.
  c.play = c.settled + 0.2;
  c.many = c.play + (b.from - rec.range.start) - 0.8;
  c.hide = c.many + 5.7;
  // The range ends just before the leaf comes to rest.
  c.end = c.play + (rec.range.end - rec.range.start) - 5;
  c.length = c.end + 6;
  return c;
})(FOREST);
