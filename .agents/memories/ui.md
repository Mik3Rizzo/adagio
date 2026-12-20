# UI
- Colour roles: blue (`--accent`) the player and the user; teal (`--accent2`) only the right hand; coral (`--accent3`) only the left; greys for reference points.
- Occasional things go in the menu, opened by the logo button (`#brand`); no extra text on screen.
- Dock: one pill, four segments, Play largest and central; inner radii smaller than outer; panels open upward and the dock keeps its height.
- Breakpoints: one row to 900 px, chips below; 820 px header loses its texts, 600 px puts the song box on its own row; 760 px loop controls behind one button.
- Frames run only while playing or once after a change (`draw` schedules `tick`); seldom-changing layers are cached (`layer`).
- A key goes dark `restrike()` before it is struck again.
- `vendor/LibreBodoni-Italic.woff2` holds only the letters of "adagio".
- Inside a Claude artifact: `window.claude` for downloads (`.zip` only) and install.
