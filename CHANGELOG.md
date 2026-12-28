# Changelog

Versions follow [semantic versioning](https://semver.org). Before 1.0, a new minor version may change names.

## 0.3.0, not released yet

### Added

- The `page` command: a guide for building a web page from the brief to the finished result
- `/impactful-ui` alone goes the whole way, from a wish to a finished and checked page
- `page choose` shows three directions as live pages on your computer, and `page answer` hands the choice to the agent
- The `check` command opens pages in a browser, clicks every button, and finds dead or covered controls, overlapping or cut off text, broken files and links, and empty screens
- Guides for `init`, `critique` and `polish`
- `page start` on the command line writes a small page with theme, layout and motion

### Fixed

- The audit no longer takes `iui-allow` in code that a page only shows for a real exception
- The audit passes over tags in plain strings of JavaScript and TypeScript

## 0.2.0, 2026-12-28

### Added

**Pages**

- Scrambled and typed text with `iuiPlayText`, `iuiScramble` and `iuiTyping`
- `iuiMarquee`, an endless band that the browser moves by itself
- `iuiAccent` with seven short accents: pulse, pop, wiggle, shake, bounce, flash and highlight
- `iuiAlong` moves elements and nodes along a line
- `iuiSortable` for lists, rows and grids, by mouse, finger and keyboard
- `iuiOnPinch` and `iuiPinchZoom`
- `iuiAnimateNative` hands an animation to the browser

**2D scenes**

- Shadows, blurs, colour filters, blend modes and masks, the same on canvas, in SVG and as pixels
- `IuiPathText`, cut off text and justified lines
- Nodes with a `label` can be reached by keyboard and are read aloud
- `iuiPanZoom`, `IuiTransformFrame` and `iuiChangeScene`
- `IuiCombinedShape`, `iuiCombinePaths` and `iuiOffsetPath` join, cut and grow shapes
- `iuiReadSvg` turns SVG files into nodes

**3D**

- Textures, `IuiSwarm` for thousands of copies, and `IuiParticles`
- Pointer events on solids, and `iuiPickSpace`

**Clips**

- Tint, fill, shadow and blur effects, letter by letter animation, text on a line, growing masks, merged and offset shapes

**Export**

- Motion blur with `shutter`, also as `--shutter` on the command line
- `iuiServeExports` and `iuiAskExport` render in a worker

**React**

- `IuiMotion` with named states that everything inside follows in order
- `useIuiSortable`

**Command line**

- `vector combine` and `vector offset`

### Changed

- `iuiTriangles` returns eight numbers per corner, because places on a texture were added
- Errors can have the code `failed`

## 0.1.0

First version, never published to a registry: core, physics, timelines, 2D and 3D scenes, vector paths and clips, math animation, export to GIF, PNG and sprites, themes, the audit, page helpers, React hooks, the command line tool and the agent skill.
