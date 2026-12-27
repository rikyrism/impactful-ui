/** The logo, drawn with the library itself. The same parts make the files in assets and the animation. */
export const LETTERS = [
  ["M0 0V24M0 -9.5V-9.4", 0],
  ["M0 24V0M0 9a9 9 0 0 1 18 0V24M18 9a9 9 0 0 1 18 0V24", 14],
  ["M0 0V34M0 12a12 12 0 1 1 24 0a12 12 0 1 1 -24 0Z", 64],
  ["M24 0V24M0 12a12 12 0 1 1 24 0a12 12 0 1 1 -24 0Z", 101],
  ["M20.5 3.5a12 12 0 1 0 0 17", 138],
  ["M6 -9V17a7 7 0 0 0 7 7h2M0 0H14", 166],
  ["M15 -12h-2a7 7 0 0 0 -7 7V24M0 0H14", 188],
  ["M0 0V13a11 11 0 0 0 22 0V0M22 0V24", 213],
  ["M0 -12V24", 249],
  ["M0 12H11", 261],
  ["M0 0V13a11 11 0 0 0 22 0V0M22 0V24", 284],
  ["M0 0V24M0 -9.5V-9.4", 320],
];

export const ACCENT = "#f04e23";

/** Line that gives way below the ball. `dent` is its depth in units of the mark, which is 48 wide. */
export const surface = (dent) => `M2 30C10 30 13 ${30 + dent} 24 ${30 + dent}C35 ${30 + dent} 38 30 46 30`;

/** The ball rests in the dent without touching the line. */
export const BALL = { x: 24, y: 24, radius: 10 };
export const DENT = 14;

export function drawLogo({ IuiGroup, IuiEllipse, IuiPathShape }, ink) {
  const line = new IuiPathShape({ path: surface(DENT), stroke: ink, strokeWidth: 5, cap: "round", join: "round" });
  const ball = new IuiEllipse({ ...BALL, fill: ACCENT });
  const mark = new IuiGroup({ children: [line, ball] });
  const letters = LETTERS.map(([path, x]) => new IuiPathShape({ path, x, stroke: ink, strokeWidth: 5, cap: "round", join: "round" }));
  const word = new IuiGroup({ x: 68, y: 16, children: letters });
  return { line, ball, mark, letters, word };
}
