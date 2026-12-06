# Zoomia

Landing page for the ZOOMIA high-speed hair dryer. A scroll-driven WebGL product
story built with Three.js: the dryer is modelled from the real product's
dimensions and textured from the real product photographs, so it rotates,
changes colourway and responds to the pointer.

## Run it

The page uses ES modules, so it has to be served over HTTP (opening
`index.html` from disk will not load the 3D scene):

```
python -m http.server 8901
```

Then open <http://127.0.0.1:8901/index.html>.

The site is fully self-contained - no network access is needed.

## Layout

```
index.html            the page
assets/3d/            stage.js (the 3D scene) and three.module.js
assets/tex/           handle textures, one per colourway
assets/img/           product shots, detail crops, logos
assets/fonts/         Cormorant Garamond and Inter
source/               the scripts that build the assets from the source photos
```

## Colourways

Pure White, Milk White, Lilac, Blush Pink and Mist Blue. Selecting one swaps
the 3D material, the page accent and the product shot together.
