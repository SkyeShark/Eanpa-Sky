# Vegetation asset attribution

`saguaro.glb` and `joshua_tree.glb` were grown and exported with
[SeedThree](https://github.com/SkyeShark/SeedThree). Each holds a grown plant in
bloom and a young one, with three levels of detail, a far picture taken from 256
directions, and the places where snow comes to rest on them. The scene reads them
with SeedThree's own loader, `vendor/seedthree/impostor-loader.js`. Which commit of
SeedThree both come from, and their checksums, stand in `vendor/seedthree/UPSTREAM.json`;
`node qa/update-seedthree.mjs` takes a newer one.

`desert_vegetation_layout_v1.json` says where they stand.

The files named `*_seed555*` and those in `materials/` belong to the plants that
stood here before. The scene does not load them any more.

SeedThree is distributed under the MIT License:

MIT License

Copyright (c) 2026 SkyeShark

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
