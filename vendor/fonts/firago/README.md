# FiraGO

The official FiraGO 1.001 web fonts from https://github.com/bBoxType/FiraGO (Fonts/FiraGO_WEB_1001),
unmodified, under the SIL Open Font License 1.1 (see `OFL.txt`).

They are here, rather than taken from npm, because the npm package carries only the Latin
characters. These files also hold FiraGO's Georgian, including the capital (Mtavruli) forms that
the OpenType `case` feature switches on. Post visuals set Georgian headlines in capitals this way.

`scripts/build-fonts.mjs` copies them into `public/brand-fonts/firago/` at build time.
