/**
 * The keyboard and mouse shortcuts, as data: the Keyboard Shortcuts dialog, Help › Reference and the
 * public Help's reference page (built in Node) all list this one table.
 */

export const SHORTCUTS: [string, string][] = [
<<<<<<< Updated upstream
  ['Space', 'Play / pause'], ['Left / Right', 'Previous / next frame'], ['Home / End', 'Go to start / end'],
=======
  ['Space', 'Play / pause, or play / stop (Settings › Space bar during playback)'], ['Left / Right', 'Previous / next frame'], ['Home / End', 'Go to start / end'],
>>>>>>> Stashed changes
  ['F2', 'Rename the active track'], ['S', 'Split at cursor'], ['Delete', 'Delete selected events'], ['Ctrl+C / Ctrl+X / Ctrl+V', 'Copy / cut / paste at cursor'],
  ['Ctrl+D', 'Duplicate'], ['Ctrl+Z / Ctrl+Y', 'Undo / redo'], ['Ctrl+A', 'Select all events'], ['G / U', 'Group / ungroup'],
  ['Alt+Enter', 'Event properties (nothing selected: Project Properties)'],
  ['Click / Shift+click', 'Select an event / select every event from the anchor to here'],
  ['Ctrl+click / Ctrl+Shift+click', 'Add or remove one event / add the range from the anchor'],
  ['Drag on empty timeline', 'Select events in the rectangle (Ctrl: add to the selection)'],
  ['Esc', 'Cancel a drag, close the top window, or clear the selection'],
  ['M', 'Insert a marker at the cursor (also during playback)'],
  ['R', 'Insert a region over the time selection (or the selected events)'],
  ['Alt+T / Alt+Shift+T', 'Next or previous take of the selected events'],
  ['Ctrl+Alt+D', 'Window layout: Default Editing (Alt+1 to Alt+9: the others)'],
  ['Ctrl+Left / Ctrl+Right', 'Previous / next marker'],
  ['Ctrl+B', 'Paste Repeat'],
  ['F8', 'Enable snapping'], ['Alt+F8', 'Quantize to frames'], ['Ctrl+F8', 'Snap to grid'], ['Shift+F8', 'Snap to markers'], ['Ctrl+Shift+F8', 'Snap to all events'],
  ['Shift while dragging', 'Invert snapping for that drag'],
  ['Drag on the ruler', 'Time selection (drag its edges to resize, its bar to move; double-click the bar: whole project)'],
  ['Shift+click on the ruler', 'Extend the time selection'],
  ['Q', 'Loop playback of the time selection'],
  ['= / -', 'Audio selected: pitch up / down a semitone; otherwise zoom in / out'],
  ['Shift+= / Shift+-', 'Pitch up / down an octave (12 semitones)'],
  ['Ctrl+= / Ctrl+-', 'Pitch up / down a cent (0.01 semitone)'],
  ['Ctrl+Shift+= or -', 'Reset pitch'],
  ['Numpad + / -', 'Same as = / - (Shift: octave)'],
  ['\\', 'Fit project in timeline'], ['Ctrl+wheel', 'Zoom timeline'], ['Shift+wheel', 'Scroll timeline'],
  ['Ctrl+S / Ctrl+O', 'Save / open project'], ['Ctrl+I', 'Import media'], ['Ctrl+M', 'Render as…'],
  ['Keyframes: Ins / Del', 'Add / delete keyframes (in the keyframe view)'], ['Keyframes: Page Up / Down', 'Previous / next keyframe'],
  ['Keyframes: Up / Down', 'Previous / next row'], ['Keyframes: wheel / Shift+wheel', 'Scroll rows / scroll in time'],
  ['Event FX chain: Alt+Left / Right', 'Move the focused chain item earlier / later (Pan/Crop included)'],
  ['Double-click a transition', 'Transition properties'],
];
