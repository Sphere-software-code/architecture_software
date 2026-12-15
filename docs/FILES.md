# Design files: saving and previewing

Phase 4. Every project has **Files** (on the Drawings tab: *Register | Files*). Upload drawings, models, PDFs and
site photos. The original is stored exactly as uploaded. A preview is made in the background where the type
allows, and each drawing revision can point at its file.

## Where files live

Local disk now, with S3-style keys, so moving to object storage later is a copy plus a config change.

| What | Key | Example |
|---|---|---|
| Original, never changed | `originals/p<project>/<yyyy>/<mm>/<sha256>.<ext>` | `originals/p3/2026/12/9f2c…e1.dwg` |
| Preview | `previews/p<project>/<sha256>.<dxf\|png\|webp>` | `previews/p3/9f2c…e1.dxf` |
| Thumbnail for lists | `previews/p<project>/<sha256>.thumb.<png\|webp>` | `previews/p3/9f2c…e1.thumb.png` |

- **Root folder:** `UPLOADS_DIR`. On the always-on site this is `/var/lib/architecture_software/uploads`, kept across deploys. Without it, the folder is `uploads/` in the repo. The test database always uses `uploads-test/`. None of these are in git.
- **The `file` table** records each file: name, key, SHA-256, size and who uploaded it. It also holds `preview_status`, `preview_kind`, `preview_storage_key`, `thumb_storage_key` and `preview_note`. The values of `preview_status` are none, pending, ready, failed and not_supported.
- **One copy per project.** Uploading the same bytes again finds the existing file (unique `(project_id, sha256)`, migration 006).
- **Upload limit:** 100 MB per upload.

## What each type becomes

| Upload | Preview | Shown with | Thumbnail |
|---|---|---|---|
| DWG | DXF made by LibreDWG `dwg2dxf` | dxf-viewer (WebGL, in the browser), with layers you can switch off | `dwg2SVG` → PNG (vips) |
| DXF | the file itself | dxf-viewer | none |
| PDF | first page as PNG (`pdftoppm`, 1800 px) | an image | PNG |
| Photo (JPEG, PNG, WebP, HEIC, TIFF, GIF…) | WebP, at most 1800 px, turned upright | an image | WebP |
| IFC | the file itself | web-ifc (WebAssembly) + three.js, in 3D | none |
| SKP, RVT, RFA, 3DM, PLN, DGN, Office files, ZIP… | none: `not_supported` | download only | none |

- **Background conversion.** Conversions run one at a time after the upload, so an upload never waits for one. Files still waiting at a restart are picked up again.
- **Limits.** Each converter is its own program, run under `prlimit`: 2 GB of memory and a CPU-time limit. It works in a throwaway folder and only ever reads the original.
- **Warnings.** Whatever a converter complains about is kept in `preview_note`. It shows on the file's page as "Notes from the conversion (what may look wrong)". The DXF viewer adds its own list: "What the viewer could not draw".
- **Retry.** "Make preview again" re-runs a conversion, for example after LibreDWG is upgraded.

**Tools on the server.**
- LibreDWG 0.15, built from GNU's signed source release into `/usr/local`, because Ubuntu has no package.
- poppler-utils (`pdftoppm`) and libvips-tools (`vipsthumbnail`), from Ubuntu.

**In the browser.**
- `web/client/*.js`, bundled by `npm run client` (esbuild) into `web/public/viewer/`.
- The packages are `dxf-viewer` and `three`, plus `web-ifc` with its `.wasm` served from `node_modules`.
- DXF text uses DejaVu Sans from the system fonts.

## Who may do what

Files follow the Drawings rules (`web/access.ts`):
- Owner, project leads and designers upload.
- Everyone who can see Drawings can open and download files.
- Accounts can't see Drawings, so they can't see Files either.

**Safety.** File bytes are always served with `X-Content-Type-Options: nosniff` and a sandboxing Content-Security-Policy, and originals always download (`Content-Disposition: attachment`). So an uploaded file can never run as a page of this site.

## Known gaps

- **LibreDWG is not AutoCAD.** Newer DWG features can come out wrong or go missing: some hatches, dimension styles, proxy objects, xrefs and annotative scales. That is why every DWG page keeps the conversion notes, and why the original is always one click away.
- **dxf-viewer** draws 2D only, with one font for all text, so SHX fonts and line weights are approximations.
- **IFC models** are drawn as plain shaded shapes: no element tree, properties or clipping planes yet.
- **No thumbnail for DXF or IFC.**

## A paid service that shows more

Autodesk Platform Services (APS) **Model Derivative**, a paid, per-use service, can translate DWG, SKP, IFC, RVT,
PDF and many more formats for its web viewer (Autodesk Viewer / APS Viewer). That covers the types marked
`not_supported` here, and gives AutoCAD-grade DWG output. It would mean:
- uploading each file to Autodesk;
- paying per translation (Flex tokens);
- an APS app with OAuth credentials.

If it's ever wanted, it fits behind the same `preview_status` flow, with `preview_kind` 'aps' holding the translated
model's URN.
