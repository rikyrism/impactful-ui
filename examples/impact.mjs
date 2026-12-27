import { BALL, DENT, drawLogo, surface } from "./logo.mjs";

/** The ball falls, the line gives way and springs back, and the letters feel the blow. */
export default function impact(iui) {
  const stage = new iui.IuiStage({ width: 640, height: 220, background: "#fffdf8", label: "A ball lands on a line and the name impactful-ui appears" });
  const { line, ball, mark, letters, word } = drawLogo(iui, "#15171a");
  const scale = 1.35;
  mark.assign({ x: 50, y: 74, scale });
  word.assign({ x: 50 + 74 * scale, y: 74 + 14 * scale, scale });
  stage.add(mark, word);

  const ground = {
    depth: 0,
    get dent() {
      return this.depth;
    },
    set dent(value) {
      this.depth = value;
      line.path = surface(value);
    },
  };
  ground.dent = 0;
  // The ball lies on the line as long as they touch.
  const rest = BALL.y - DENT;
  const landing = iui.iuiSpringEase({ duration: 520, bounce: 0.5 });
  const timeline = new iui.IuiTimeline()
    .to(ball, { y: { from: -90, to: rest } }, { duration: 420, ease: "quad-in" })
    .label("hit")
    .to(ball, { y: BALL.y }, { at: "hit", duration: landing.duration, ease: landing.ease })
    .to(ground, { dent: DENT }, { at: "hit", duration: landing.duration, ease: landing.ease })
    .from(letters, { y: 26, opacity: 0 }, { at: "hit+40", duration: 620, ease: iui.iuiSpringEase({ duration: 420, bounce: 0.35 }).ease, delay: iui.iuiStagger(32) })
    .wait(1300);
  return { stage, timeline };
}
