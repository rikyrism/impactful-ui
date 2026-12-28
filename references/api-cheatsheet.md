# API cheatsheet

Import from `impactful-ui`, or from a part such as `impactful-ui/timeline`. React comes from `impactful-ui/react`. The types have the details.

## Movement

| Name | Does |
| --- | --- |
| `new IuiMover(value, { spring })` | live number: `to`, `glide`, `release`, `jump`, `track`, `stop`, `onChange`, `onSettle` |
| `iuiSpringMotion`, `iuiGlideMotion`, `iuiInertiaMotion` | movement as a function: `{ duration, target, at(ms) }` |
| `iuiSpringEase({ duration, bounce })` | `{ ease, duration }` for a timeline |
| `iuiRubberBand(value, bounds)` | gives way beyond limits |
| `new IuiVelocityTracker()` | speed of a pointer |

## Time

| Name | Does |
| --- | --- |
| `new IuiTimeline({ repeat, alternate, defaults })` | `to`, `from`, `set`, `call`, `wait`, `label`, `add`, `play`, `seek`, `revert` |
| `iuiStagger(step, { from, limit })` | delay per item |
| `iuiSequence` | a timeline from a list of steps, written as data |
| `new IuiScrubber(timeline, { halfLife })` | follows an outside progress softly |
| `iuiResolveEase`, `iuiBezierEase`, `iuiStepsEase`, `iuiEaseToCss` | easings, and their CSS |
| `iuiAnimate`, `iuiAnimateNative` | one tween at once, the second one run by the browser itself |
| `iuiAccent(targets, "pop")` | short accents, by name in `IUI_ACCENTS` |
| `iuiAlong(targets, path, { turn })` | stand-ins whose `progress` moves targets along a line |
| `iuiInspectTimeline(timeline)` | finds values that jump |

## Scenes

| Name | Does |
| --- | --- |
| `new IuiStage({ width, height, label })` | `add`, `mount`, `toSvg`, `toPixels`, `renderToContext` |
| `IuiGroup` `IuiRect` `IuiEllipse` `IuiArc` `IuiStar` `IuiLine` `IuiPathShape` `IuiText` `IuiImage` | nodes |
| `IuiPathText` `IuiCombinedShape` | text along a line, shapes that join or cut |
| `filter` `shadow` `blur` `blend` `clip` `mask` `maskMode` | looks that every node has |
| `label` `role` `aria` | let people reach a node without a mouse |
| `iuiPanZoom(stage, group)` | `fit`, `show`, `zoomTo` for a scene that is used like a map |
| `new IuiTransformFrame(stage)` | `attach(node)` to resize, turn and move by hand |
| `iuiChangeScene(from, to, kind, { size })` | one scene gives way to the next, by name in `IUI_SCENE_CHANGES` |
| `iuiReadSvg(text)` | an SVG file as nodes |
| `iuiDraggable(node, stage)` | dragging inside a scene |
| `IuiVectorClip`, `IuiClipNode` | clips stored as JSON |
| `IuiPath.parse(d)` | `length`, `at`, `slice`, `nearest`, `contains`, `transform`, `toString` |
| `iuiMorphPath(a, b)` | shape between two shapes |
| `iuiCombinePaths(kind, paths)`, `iuiOffsetPath(path, by)`, `iuiSimplifyPath` | join, cut, grow, clean up |

## Space

| Name | Does |
| --- | --- |
| `new IuiCamera({ perspective })` | `project`, `ray` |
| `IuiSpaceView` `IuiCssSpace` `IuiWebglSpace` | three ways to show the same nodes |
| `IuiMesh` `IuiSpaceLine` `IuiSprite` `IuiSpaceGroup` | nodes in space |
| `IuiSwarm` `IuiParticles` | thousands of copies, sparks and dust |
| `texture` on `IuiMesh` | a picture on a solid |
| `node.on("click", run)`, `iuiPickSpace` | what lies under the pointer |
| `iuiBoxGeometry` `iuiSphereGeometry` `iuiTorusGeometry` `iuiExtrudeGeometry` | solids |
| `iuiRingLayout` `iuiGridLayout` `iuiBallLayout` `iuiFlowLayout` | places for items |
| `new IuiOrbit(camera)` | turning with the pointer |

## Math

`IuiAxes` with `plot`, `plotParametric`, `plotImplicit` · `iuiParseExpression` · `iuiIntegrate` · `iuiDerivative` · `iuiTangentLine` · `iuiAreaBars` · `iuiStreamlines` · `IuiStepText` · `IuiNumber` · `iuiArrowPath` · `iuiBracePath`

## Files

`iuiExportGif` · `iuiRenderFrames` with `shutter` · `iuiServeExports` and `iuiAskExport` for workers · `iuiEncodePng` · `iuiPackSprites` · `iuiSpriteCss` · `IuiGifWriter`

## Interface

| Name | Does |
| --- | --- |
| `iuiThemeCss({ accent })`, `iuiCreatePalette` | light and dark colours by role |
| `iuiContrast`, `iuiReadableColor`, `iuiNeededContrast` | readable text |
| `iuiMotionGuard` | how much motion people want |
| `iuiAudit(files, config)` | findings in styles and markup |
| `iuiFlip`, `iuiExpand` | layout moves |
| `iuiScrollLink`, `iuiWhenVisible`, `iuiPlayWhenVisible` | scrolling and visibility |
| `iuiSplitText(element, "word")` | parts for text effects, still read as one text |
| `iuiPlayText` with `iuiScramble` or `iuiTyping` | text that settles or is typed |
| `iuiMarquee(element, { speed })` | endless band that the browser moves |
| `iuiSortable(list, { onSort })` | sorting by mouse, finger and keyboard |
| `iuiOnPinch`, `iuiPinchZoom` | two fingers, trackpad and wheel |
| `iuiOnHover`, `iuiOnPan`, `iuiDragElement` | pointers |

## Core

`iuiSignal` · `iuiComputed` · `iuiEffect` · `IuiScope` · `IuiRandom` · `IuiScheduler` · `iuiManualSource` · `iuiMix` · `iuiParseColor` · `iuiMixColor`

## React

```tsx
import { IuiStage, useIuiPresence, useIuiSpring, useIuiStyle, useIuiTimeline } from "impactful-ui/react";
import { IuiEllipse, IuiTimeline } from "impactful-ui";

export function Panel({ open }: { open: boolean }) {
  const x = useIuiSpring(open ? 0 : -240, { duration: 350, bounce: 0.1 });
  return <aside {...useIuiStyle<HTMLElement>(x, (value) => ({ translate: `${value}px` }))}>Menu</aside>;
}

export function Notice({ open }: { open: boolean }) {
  const { isMounted, ref } = useIuiPresence<HTMLDivElement>(open, (element) => new IuiTimeline().to(element, { opacity: 0 }, { duration: 150 }).play());
  return isMounted ? <div ref={ref}>Saved</div> : null;
}

export function Intro() {
  const { ref } = useIuiTimeline<HTMLElement>((timeline, root) => {
    timeline.from(root.querySelectorAll("h1, p"), { y: 12, opacity: 0 }, { duration: 300 });
  });
  return (
    <header ref={ref}>
      <h1>Hello</h1>
      <p>World</p>
      <IuiStage width={120} height={60} label="A dot" setup={(stage) => void stage.add(new IuiEllipse({ x: 60, y: 30, radius: 12, fill: "#f04e23" }))} />
    </header>
  );
}
```

`IuiMotion` moves between named states, and everything inside follows in order. `timing` takes `duration`, `ease`, `delay`, `stagger` and `when`. `goneIn` names the state in which it leaves the page:

```tsx
import { IuiMotion, type IuiMotionStates, useIuiSortable } from "impactful-ui/react";

const panel: IuiMotionStates = {
  open: { to: { opacity: 1 }, timing: { stagger: 40, when: "before" } },
  closed: { to: { opacity: 0 }, timing: { stagger: -20, when: "after" } },
};
const row: IuiMotionStates = { open: { to: { x: 0, opacity: 1 } }, closed: { to: { x: -12, opacity: 0 } } };

export function Tasks({ open, tasks, onSort }: { open: boolean; tasks: string[]; onSort: (tasks: string[]) => void }) {
  const { ref } = useIuiSortable<string, HTMLUListElement>(tasks, onSort);
  return (
    <IuiMotion state={open ? "open" : "closed"} goneIn="closed" states={panel}>
      <IuiMotion as="h2" states={row}>Tasks</IuiMotion>
      <ul ref={ref}>{tasks.map((task) => <li key={task}>{task}</li>)}</ul>
    </IuiMotion>
  );
}
```

More hooks: `useIuiValue`, `useIuiSignal`, `useIuiReducedMotion`, `useIuiVisible`, `useIuiScroll`, `useIuiFrame`, `useIuiScope`, `useIuiCallback`.
