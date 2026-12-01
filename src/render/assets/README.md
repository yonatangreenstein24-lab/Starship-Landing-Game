# Render assets

- `earth-day.jpg`: NASA Blue Marble (land surface, shallow water and shaded topography), resized to 2048×1024. NASA imagery is public domain. Source file: `example/img/earth-blue-marble.jpg` from the `three-globe` npm package (MIT).
- `earth-clouds.jpg`: global cloud cover, converted to greyscale and resized to 2048×1024. Source: `example/clouds/clouds.png` from the `three-globe` npm package (MIT).

Both images are embedded in the single-file build as data URLs (see `scripts/build.mjs`). They are only drawn in the space shots: hot staging and boostback in the intro, and Starship in orbit during the interlude.
