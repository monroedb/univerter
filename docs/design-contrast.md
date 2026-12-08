# Contrast check: soft tactile tokens (v1.1)

Computed for the tokens in `packages/ui/src/styles/tokens.css` (D8). WCAG 2.x relative luminance; alpha colours composited over their background. Text pairs need 4.5:1, UI pairs (focus ring, control borders) 3:1. Hairlines (`--color-line*`) are decorative container edges and are not used as the only cue for any control; controls use `--color-control`.

v1.1: dark `--color-ink-subtle` raised from `#A39B8C` to `#ADA596` so subtle text passes on every dark strong tint; category tints are explicit per theme (no `color-mix`).

## Base palette

| Theme | Pair | FG | BG | Ratio | Min | Result |
|---|---|---|---|---|---|---|
| light | ink on bg | #1E1B16 | #FAF5EA | 15.78 | 4.5 | pass |
| light | muted on bg | #5A5347 | #FAF5EA | 6.99 | 4.5 | pass |
| light | subtle on bg | #6E675A | #FAF5EA | 5.15 | 4.5 | pass |
| light | accent text/link on bg | #0B6E68 | #FAF5EA | 5.61 | 4.5 | pass |
| light | focus ring vs bg (UI) | #0B6E68 | #FAF5EA | 5.61 | 3 | pass |
| light | control border vs bg (UI) | #8D8576 | #FAF5EA | 3.36 | 3 | pass |
| light | danger text on bg | #B42318 | #FAF5EA | 6.05 | 4.5 | pass |
| light | success text on bg | #16794A | #FAF5EA | 4.99 | 4.5 | pass |
| light | warning text on bg | #8A5A00 | #FAF5EA | 5.45 | 4.5 | pass |
| light | ink on bg2 | #1E1B16 | #F3ECDD | 14.59 | 4.5 | pass |
| light | muted on bg2 | #5A5347 | #F3ECDD | 6.46 | 4.5 | pass |
| light | subtle on bg2 | #6E675A | #F3ECDD | 4.76 | 4.5 | pass |
| light | accent text/link on bg2 | #0B6E68 | #F3ECDD | 5.18 | 4.5 | pass |
| light | focus ring vs bg2 (UI) | #0B6E68 | #F3ECDD | 5.18 | 3 | pass |
| light | control border vs bg2 (UI) | #8D8576 | #F3ECDD | 3.11 | 3 | pass |
| light | danger text on bg2 | #B42318 | #F3ECDD | 5.59 | 4.5 | pass |
| light | success text on bg2 | #16794A | #F3ECDD | 4.62 | 4.5 | pass |
| light | warning text on bg2 | #8A5A00 | #F3ECDD | 5.04 | 4.5 | pass |
| light | ink on surface | #1E1B16 | #FFFDF8 | 16.88 | 4.5 | pass |
| light | muted on surface | #5A5347 | #FFFDF8 | 7.48 | 4.5 | pass |
| light | subtle on surface | #6E675A | #FFFDF8 | 5.51 | 4.5 | pass |
| light | accent text/link on surface | #0B6E68 | #FFFDF8 | 6.00 | 4.5 | pass |
| light | focus ring vs surface (UI) | #0B6E68 | #FFFDF8 | 6.00 | 3 | pass |
| light | control border vs surface (UI) | #8D8576 | #FFFDF8 | 3.59 | 3 | pass |
| light | danger text on surface | #B42318 | #FFFDF8 | 6.47 | 4.5 | pass |
| light | success text on surface | #16794A | #FFFDF8 | 5.34 | 4.5 | pass |
| light | warning text on surface | #8A5A00 | #FFFDF8 | 5.83 | 4.5 | pass |
| light | ink on field | #1E1B16 | #FFFFFF | 17.16 | 4.5 | pass |
| light | muted on field | #5A5347 | #FFFFFF | 7.60 | 4.5 | pass |
| light | subtle on field | #6E675A | #FFFFFF | 5.60 | 4.5 | pass |
| light | accent text/link on field | #0B6E68 | #FFFFFF | 6.10 | 4.5 | pass |
| light | focus ring vs field (UI) | #0B6E68 | #FFFFFF | 6.10 | 3 | pass |
| light | control border vs field (UI) | #8D8576 | #FFFFFF | 3.65 | 3 | pass |
| light | danger text on field | #B42318 | #FFFFFF | 6.57 | 4.5 | pass |
| light | success text on field | #16794A | #FFFFFF | 5.43 | 4.5 | pass |
| light | warning text on field | #8A5A00 | #FFFFFF | 5.93 | 4.5 | pass |
| light | text on accent fill (primary) | #FFFFFF | #0B6E68 | 6.10 | 4.5 | pass |
| light | primary button (ink fill) text | #FAF5EA | #1E1B16 | 15.78 | 4.5 | pass |
| light | on-cat text on documents | #1E1B16 | #FBE38A | 13.45 | 4.5 | pass |
| light | focus-on-cat ring vs documents (UI) | #0B6E68 | #FBE38A | 4.78 | 3 | pass |
| light | on-cat text on images | #1E1B16 | #FFB5CF | 10.43 | 4.5 | pass |
| light | focus-on-cat ring vs images (UI) | #0B6E68 | #FFB5CF | 3.71 | 3 | pass |
| light | on-cat text on audio | #1E1B16 | #A8E6A1 | 11.85 | 4.5 | pass |
| light | focus-on-cat ring vs audio (UI) | #0B6E68 | #A8E6A1 | 4.21 | 3 | pass |
| light | on-cat text on video | #1E1B16 | #A9D4FF | 11.07 | 4.5 | pass |
| light | focus-on-cat ring vs video (UI) | #0B6E68 | #A9D4FF | 3.93 | 3 | pass |
| light | on-cat text on data | #1E1B16 | #FFB98A | 10.26 | 4.5 | pass |
| light | focus-on-cat ring vs data (UI) | #0B6E68 | #FFB98A | 3.65 | 3 | pass |
| light | on-cat text on brand | #1E1B16 | #BDEDE4 | 13.40 | 4.5 | pass |
| light | focus-on-cat ring vs brand (UI) | #0B6E68 | #BDEDE4 | 4.76 | 3 | pass |
| light | on-cat text on lock | #1E1B16 | #D9CCFF | 11.47 | 4.5 | pass |
| light | focus-on-cat ring vs lock (UI) | #0B6E68 | #D9CCFF | 4.07 | 3 | pass |
| dark | ink on bg | #EFE8DA | #171512 | 14.95 | 4.5 | pass |
| dark | muted on bg | #BFB7A8 | #171512 | 9.16 | 4.5 | pass |
| dark | subtle on bg | #ADA596 | #171512 | 7.46 | 4.5 | pass |
| dark | accent text/link on bg | #5FD6C9 | #171512 | 10.37 | 4.5 | pass |
| dark | focus ring vs bg (UI) | #5FD6C9 | #171512 | 10.37 | 3 | pass |
| dark | control border vs bg (UI) | #7D7568 | #171512 | 4.01 | 3 | pass |
| dark | danger text on bg | #FF8A7A | #171512 | 7.96 | 4.5 | pass |
| dark | success text on bg | #5FD99A | #171512 | 10.31 | 4.5 | pass |
| dark | warning text on bg | #F2C14E | #171512 | 10.86 | 4.5 | pass |
| dark | ink on bg2 | #EFE8DA | #12100E | 15.57 | 4.5 | pass |
| dark | muted on bg2 | #BFB7A8 | #12100E | 9.54 | 4.5 | pass |
| dark | subtle on bg2 | #ADA596 | #12100E | 7.77 | 4.5 | pass |
| dark | accent text/link on bg2 | #5FD6C9 | #12100E | 10.80 | 4.5 | pass |
| dark | focus ring vs bg2 (UI) | #5FD6C9 | #12100E | 10.80 | 3 | pass |
| dark | control border vs bg2 (UI) | #7D7568 | #12100E | 4.17 | 3 | pass |
| dark | danger text on bg2 | #FF8A7A | #12100E | 8.29 | 4.5 | pass |
| dark | success text on bg2 | #5FD99A | #12100E | 10.74 | 4.5 | pass |
| dark | warning text on bg2 | #F2C14E | #12100E | 11.31 | 4.5 | pass |
| dark | ink on surface | #EFE8DA | #201D19 | 13.77 | 4.5 | pass |
| dark | muted on surface | #BFB7A8 | #201D19 | 8.44 | 4.5 | pass |
| dark | subtle on surface | #ADA596 | #201D19 | 6.87 | 4.5 | pass |
| dark | accent text/link on surface | #5FD6C9 | #201D19 | 9.55 | 4.5 | pass |
| dark | focus ring vs surface (UI) | #5FD6C9 | #201D19 | 9.55 | 3 | pass |
| dark | control border vs surface (UI) | #7D7568 | #201D19 | 3.69 | 3 | pass |
| dark | danger text on surface | #FF8A7A | #201D19 | 7.33 | 4.5 | pass |
| dark | success text on surface | #5FD99A | #201D19 | 9.49 | 4.5 | pass |
| dark | warning text on surface | #F2C14E | #201D19 | 10.00 | 4.5 | pass |
| dark | ink on field | #EFE8DA | #1B1915 | 14.40 | 4.5 | pass |
| dark | muted on field | #BFB7A8 | #1B1915 | 8.82 | 4.5 | pass |
| dark | subtle on field | #ADA596 | #1B1915 | 7.19 | 4.5 | pass |
| dark | accent text/link on field | #5FD6C9 | #1B1915 | 9.99 | 4.5 | pass |
| dark | focus ring vs field (UI) | #5FD6C9 | #1B1915 | 9.99 | 3 | pass |
| dark | control border vs field (UI) | #7D7568 | #1B1915 | 3.86 | 3 | pass |
| dark | danger text on field | #FF8A7A | #1B1915 | 7.66 | 4.5 | pass |
| dark | success text on field | #5FD99A | #1B1915 | 9.93 | 4.5 | pass |
| dark | warning text on field | #F2C14E | #1B1915 | 10.46 | 4.5 | pass |
| dark | text on accent fill (primary) | #0F1A18 | #5FD6C9 | 10.12 | 4.5 | pass |
| dark | primary button (ink fill) text | #171512 | #EFE8DA | 14.95 | 4.5 | pass |
| dark | on-cat text on documents | #16130F | #E2CB62 | 11.42 | 4.5 | pass |
| dark | focus-on-cat ring vs documents (UI) | #16130F | #E2CB62 | 11.42 | 3 | pass |
| dark | on-cat text on images | #16130F | #E79AB8 | 8.56 | 4.5 | pass |
| dark | focus-on-cat ring vs images (UI) | #16130F | #E79AB8 | 8.56 | 3 | pass |
| dark | on-cat text on audio | #16130F | #8FCB88 | 9.76 | 4.5 | pass |
| dark | focus-on-cat ring vs audio (UI) | #16130F | #8FCB88 | 9.76 | 3 | pass |
| dark | on-cat text on video | #16130F | #8DB9E8 | 9.03 | 4.5 | pass |
| dark | focus-on-cat ring vs video (UI) | #16130F | #8DB9E8 | 9.03 | 3 | pass |
| dark | on-cat text on data | #16130F | #E99D6A | 8.37 | 4.5 | pass |
| dark | focus-on-cat ring vs data (UI) | #16130F | #E99D6A | 8.37 | 3 | pass |
| dark | on-cat text on brand | #16130F | #7FCFC2 | 10.23 | 4.5 | pass |
| dark | focus-on-cat ring vs brand (UI) | #16130F | #7FCFC2 | 10.23 | 3 | pass |
| dark | on-cat text on lock | #16130F | #B7A6EE | 8.55 | 4.5 | pass |
| dark | focus-on-cat ring vs lock (UI) | #16130F | #B7A6EE | 8.55 | 3 | pass |

0 failures

## Category tints (hero, drop zone, drag-over, selected rows)

Light tints are 22% / 40% of the pastel over `--color-surface`; dark tints are hand-picked darker, desaturated versions (documents leans amber so it does not turn olive).

| Theme | Pair | FG | BG | Ratio | Min | Result |
|---|---|---|---|---|---|---|
| light | ink on documents tint | #1E1B16 | #FEF7E0 | 16.01 | 4.5 | pass |
| light | muted on documents tint | #5A5347 | #FEF7E0 | 7.09 | 4.5 | pass |
| light | subtle on documents tint | #6E675A | #FEF7E0 | 5.22 | 4.5 | pass |
| light | link on documents tint | #0B6E68 | #FEF7E0 | 5.69 | 4.5 | pass |
| light | focus vs documents tint (UI) | #0B6E68 | #FEF7E0 | 5.69 | 3 | pass |
| light | ink on documents tint-strong | #1E1B16 | #FDF3CC | 15.42 | 4.5 | pass |
| light | muted on documents tint-strong | #5A5347 | #FDF3CC | 6.83 | 4.5 | pass |
| light | subtle on documents tint-strong | #6E675A | #FDF3CC | 5.03 | 4.5 | pass |
| light | link on documents tint-strong | #0B6E68 | #FDF3CC | 5.48 | 4.5 | pass |
| light | focus vs documents tint-strong (UI) | #0B6E68 | #FDF3CC | 5.48 | 3 | pass |
| light | ink on images tint | #1E1B16 | #FFEDEF | 15.21 | 4.5 | pass |
| light | muted on images tint | #5A5347 | #FFEDEF | 6.74 | 4.5 | pass |
| light | subtle on images tint | #6E675A | #FFEDEF | 4.96 | 4.5 | pass |
| light | link on images tint | #0B6E68 | #FFEDEF | 5.40 | 4.5 | pass |
| light | focus vs images tint (UI) | #0B6E68 | #FFEDEF | 5.40 | 3 | pass |
| light | ink on images tint-strong | #1E1B16 | #FFE0E8 | 13.96 | 4.5 | pass |
| light | muted on images tint-strong | #5A5347 | #FFE0E8 | 6.18 | 4.5 | pass |
| light | subtle on images tint-strong | #6E675A | #FFE0E8 | 4.55 | 4.5 | pass |
| light | link on images tint-strong | #0B6E68 | #FFE0E8 | 4.96 | 4.5 | pass |
| light | focus vs images tint-strong (UI) | #0B6E68 | #FFE0E8 | 4.96 | 3 | pass |
| light | ink on audio tint | #1E1B16 | #ECF8E5 | 15.63 | 4.5 | pass |
| light | muted on audio tint | #5A5347 | #ECF8E5 | 6.92 | 4.5 | pass |
| light | subtle on audio tint | #6E675A | #ECF8E5 | 5.10 | 4.5 | pass |
| light | link on audio tint | #0B6E68 | #ECF8E5 | 5.55 | 4.5 | pass |
| light | focus vs audio tint (UI) | #0B6E68 | #ECF8E5 | 5.55 | 3 | pass |
| light | ink on audio tint-strong | #1E1B16 | #DCF4D5 | 14.67 | 4.5 | pass |
| light | muted on audio tint-strong | #5A5347 | #DCF4D5 | 6.49 | 4.5 | pass |
| light | subtle on audio tint-strong | #6E675A | #DCF4D5 | 4.78 | 4.5 | pass |
| light | link on audio tint-strong | #0B6E68 | #DCF4D5 | 5.21 | 4.5 | pass |
| light | focus vs audio tint-strong (UI) | #0B6E68 | #DCF4D5 | 5.21 | 3 | pass |
| light | ink on video tint | #1E1B16 | #ECF4FA | 15.44 | 4.5 | pass |
| light | muted on video tint | #5A5347 | #ECF4FA | 6.84 | 4.5 | pass |
| light | subtle on video tint | #6E675A | #ECF4FA | 5.04 | 4.5 | pass |
| light | link on video tint | #0B6E68 | #ECF4FA | 5.48 | 4.5 | pass |
| light | focus vs video tint (UI) | #0B6E68 | #ECF4FA | 5.48 | 3 | pass |
| light | ink on video tint-strong | #1E1B16 | #DDEDFB | 14.37 | 4.5 | pass |
| light | muted on video tint-strong | #5A5347 | #DDEDFB | 6.36 | 4.5 | pass |
| light | subtle on video tint-strong | #6E675A | #DDEDFB | 4.69 | 4.5 | pass |
| light | link on video tint-strong | #0B6E68 | #DDEDFB | 5.10 | 4.5 | pass |
| light | focus vs video tint-strong (UI) | #0B6E68 | #DDEDFB | 5.10 | 3 | pass |
| light | ink on data tint | #1E1B16 | #FFEEE0 | 15.17 | 4.5 | pass |
| light | muted on data tint | #5A5347 | #FFEEE0 | 6.72 | 4.5 | pass |
| light | subtle on data tint | #6E675A | #FFEEE0 | 4.95 | 4.5 | pass |
| light | link on data tint | #0B6E68 | #FFEEE0 | 5.39 | 4.5 | pass |
| light | focus vs data tint (UI) | #0B6E68 | #FFEEE0 | 5.39 | 3 | pass |
| light | ink on data tint-strong | #1E1B16 | #FFE2CC | 13.90 | 4.5 | pass |
| light | muted on data tint-strong | #5A5347 | #FFE2CC | 6.15 | 4.5 | pass |
| light | subtle on data tint-strong | #6E675A | #FFE2CC | 4.53 | 4.5 | pass |
| light | link on data tint-strong | #0B6E68 | #FFE2CC | 4.94 | 4.5 | pass |
| light | focus vs data tint-strong (UI) | #0B6E68 | #FFE2CC | 4.94 | 3 | pass |
| light | ink on accent tint | #1E1B16 | #F0F9F4 | 15.99 | 4.5 | pass |
| light | muted on accent tint | #5A5347 | #F0F9F4 | 7.08 | 4.5 | pass |
| light | subtle on accent tint | #6E675A | #F0F9F4 | 5.22 | 4.5 | pass |
| light | link on accent tint | #0B6E68 | #F0F9F4 | 5.68 | 4.5 | pass |
| light | focus vs accent tint (UI) | #0B6E68 | #F0F9F4 | 5.68 | 3 | pass |
| light | ink on accent tint-strong | #1E1B16 | #E5F7F0 | 15.44 | 4.5 | pass |
| light | muted on accent tint-strong | #5A5347 | #E5F7F0 | 6.84 | 4.5 | pass |
| light | subtle on accent tint-strong | #6E675A | #E5F7F0 | 5.04 | 4.5 | pass |
| light | link on accent tint-strong | #0B6E68 | #E5F7F0 | 5.49 | 4.5 | pass |
| light | focus vs accent tint-strong (UI) | #0B6E68 | #E5F7F0 | 5.49 | 3 | pass |
| dark | ink on documents tint | #EFE8DA | #2E2617 | 12.25 | 4.5 | pass |
| dark | muted on documents tint | #BFB7A8 | #2E2617 | 7.51 | 4.5 | pass |
| dark | subtle on documents tint | #ADA596 | #2E2617 | 6.12 | 4.5 | pass |
| dark | link on documents tint | #5FD6C9 | #2E2617 | 8.50 | 4.5 | pass |
| dark | focus vs documents tint (UI) | #5FD6C9 | #2E2617 | 8.50 | 3 | pass |
| dark | ink on documents tint-strong | #EFE8DA | #3D311A | 10.42 | 4.5 | pass |
| dark | muted on documents tint-strong | #BFB7A8 | #3D311A | 6.39 | 4.5 | pass |
| dark | subtle on documents tint-strong | #ADA596 | #3D311A | 5.20 | 4.5 | pass |
| dark | link on documents tint-strong | #5FD6C9 | #3D311A | 7.23 | 4.5 | pass |
| dark | focus vs documents tint-strong (UI) | #5FD6C9 | #3D311A | 7.23 | 3 | pass |
| dark | ink on images tint | #EFE8DA | #2F1F28 | 12.78 | 4.5 | pass |
| dark | muted on images tint | #BFB7A8 | #2F1F28 | 7.83 | 4.5 | pass |
| dark | subtle on images tint | #ADA596 | #2F1F28 | 6.38 | 4.5 | pass |
| dark | link on images tint | #5FD6C9 | #2F1F28 | 8.87 | 4.5 | pass |
| dark | focus vs images tint (UI) | #5FD6C9 | #2F1F28 | 8.87 | 3 | pass |
| dark | ink on images tint-strong | #EFE8DA | #432A38 | 10.59 | 4.5 | pass |
| dark | muted on images tint-strong | #BFB7A8 | #432A38 | 6.49 | 4.5 | pass |
| dark | subtle on images tint-strong | #ADA596 | #432A38 | 5.29 | 4.5 | pass |
| dark | link on images tint-strong | #5FD6C9 | #432A38 | 7.34 | 4.5 | pass |
| dark | focus vs images tint-strong (UI) | #5FD6C9 | #432A38 | 7.34 | 3 | pass |
| dark | ink on audio tint | #EFE8DA | #1F2A1F | 12.22 | 4.5 | pass |
| dark | muted on audio tint | #BFB7A8 | #1F2A1F | 7.49 | 4.5 | pass |
| dark | subtle on audio tint | #ADA596 | #1F2A1F | 6.10 | 4.5 | pass |
| dark | link on audio tint | #5FD6C9 | #1F2A1F | 8.48 | 4.5 | pass |
| dark | focus vs audio tint (UI) | #5FD6C9 | #1F2A1F | 8.48 | 3 | pass |
| dark | ink on audio tint-strong | #EFE8DA | #2A3B29 | 9.81 | 4.5 | pass |
| dark | muted on audio tint-strong | #BFB7A8 | #2A3B29 | 6.01 | 4.5 | pass |
| dark | subtle on audio tint-strong | #ADA596 | #2A3B29 | 4.90 | 4.5 | pass |
| dark | link on audio tint-strong | #5FD6C9 | #2A3B29 | 6.80 | 4.5 | pass |
| dark | focus vs audio tint-strong (UI) | #5FD6C9 | #2A3B29 | 6.80 | 3 | pass |
| dark | ink on video tint | #EFE8DA | #1B2431 | 12.82 | 4.5 | pass |
| dark | muted on video tint | #BFB7A8 | #1B2431 | 7.86 | 4.5 | pass |
| dark | subtle on video tint | #ADA596 | #1B2431 | 6.40 | 4.5 | pass |
| dark | link on video tint | #5FD6C9 | #1B2431 | 8.89 | 4.5 | pass |
| dark | focus vs video tint (UI) | #5FD6C9 | #1B2431 | 8.89 | 3 | pass |
| dark | ink on video tint-strong | #EFE8DA | #253447 | 10.37 | 4.5 | pass |
| dark | muted on video tint-strong | #BFB7A8 | #253447 | 6.35 | 4.5 | pass |
| dark | subtle on video tint-strong | #ADA596 | #253447 | 5.18 | 4.5 | pass |
| dark | link on video tint-strong | #5FD6C9 | #253447 | 7.19 | 4.5 | pass |
| dark | focus vs video tint-strong (UI) | #5FD6C9 | #253447 | 7.19 | 3 | pass |
| dark | ink on data tint | #EFE8DA | #30221A | 12.58 | 4.5 | pass |
| dark | muted on data tint | #BFB7A8 | #30221A | 7.71 | 4.5 | pass |
| dark | subtle on data tint | #ADA596 | #30221A | 6.28 | 4.5 | pass |
| dark | link on data tint | #5FD6C9 | #30221A | 8.73 | 4.5 | pass |
| dark | focus vs data tint (UI) | #5FD6C9 | #30221A | 8.73 | 3 | pass |
| dark | ink on data tint-strong | #EFE8DA | #45301F | 10.16 | 4.5 | pass |
| dark | muted on data tint-strong | #BFB7A8 | #45301F | 6.22 | 4.5 | pass |
| dark | subtle on data tint-strong | #ADA596 | #45301F | 5.07 | 4.5 | pass |
| dark | link on data tint-strong | #5FD6C9 | #45301F | 7.05 | 4.5 | pass |
| dark | focus vs data tint-strong (UI) | #5FD6C9 | #45301F | 7.05 | 3 | pass |
| dark | ink on accent tint | #EFE8DA | #172A27 | 12.33 | 4.5 | pass |
| dark | muted on accent tint | #BFB7A8 | #172A27 | 7.56 | 4.5 | pass |
| dark | subtle on accent tint | #ADA596 | #172A27 | 6.16 | 4.5 | pass |
| dark | link on accent tint | #5FD6C9 | #172A27 | 8.55 | 4.5 | pass |
| dark | focus vs accent tint (UI) | #5FD6C9 | #172A27 | 8.55 | 3 | pass |
| dark | ink on accent tint-strong | #EFE8DA | #203B37 | 9.89 | 4.5 | pass |
| dark | muted on accent tint-strong | #BFB7A8 | #203B37 | 6.06 | 4.5 | pass |
| dark | subtle on accent tint-strong | #ADA596 | #203B37 | 4.94 | 4.5 | pass |
| dark | link on accent tint-strong | #5FD6C9 | #203B37 | 6.86 | 4.5 | pass |
| dark | focus vs accent tint-strong (UI) | #5FD6C9 | #203B37 | 6.86 | 3 | pass |
