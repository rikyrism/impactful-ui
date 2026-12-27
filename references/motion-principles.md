# Motion principles

## Does it need to move

Good reasons are feedback (it was pressed), continuity (this is the same thing, over there), order (look here first) and attention (something needs you). "It feels empty" is not one. Things seen a hundred times a day should hardly move at all.

## How long

| What happens | Time | Curve |
| --- | --- | --- |
| press, hover, small colour change | 100 to 150 ms | out |
| tooltip, switch, icon | 150 to 250 ms | strong out |
| menu, popover, disclosure | 200 to 350 ms | strong out |
| dialog, sheet, layout move | 250 to 450 ms | strong out or a calm spring |
| the one focal moment | 500 to 900 ms | very strong out |
| slow background loop | several seconds | linear or sine |

Leaving takes about two thirds of the time of coming. Tools for daily work stay at the short end. The names in `IUI_DURATIONS` follow this table.

## Which curve

- Coming in or answering a press: fast first, then slow. `snappy`, `cubic-out`.
- Moving across the screen: slow at both ends. `travel`, `cubic-in-out`.
- Leaving: `exit`.
- Following a finger or scrolling: `linear`.
- Anything that can be interrupted: a spring.
- Overshoot only for small, playful things.

## How far

4 to 16 pixels are enough for interface parts. Scale from 0.96, never from 0. Let things come from where they belong: a menu grows out of its button. Set `transform-origin` to match.

## Several things

30 to 80 ms between items, at most about 300 to 500 ms in total. One focal moment per view, everything else quiet. Items that belong together move together.

## Interruption

People do not wait for animation. A new target starts from what is visible right now, at the present speed. `IuiMover`, `iuiFlip` and `iuiExpand` do this. Never queue and never block input.

## Less motion

| Effect | Then |
| --- | --- |
| entrance | no travel, at most a fade of 150 ms |
| layout move, counter, parallax | the final state at once |
| working indicator | slower, but not stopped |
| loop, marquee, shimmer | still, with everything visible |
| dragging | follows the hand, no coasting |
| autoplay | off, with controls |

`iuiMotionGuard.plan(kind)` returns these decisions. The setting can change while the page is open, so ask when something starts. Any loop longer than five seconds needs a way to pause it.

## Checking

1. Play it at a tenth of the speed: `timeline.rate = 0.1`.
2. Look at the first and last frame. They must match the resting states.
3. Trigger it twice, quickly.
4. Trigger the way out before the way in has finished.
5. Turn on less motion and do it all again.
