# Notices for office-vir releases

office-vir releases contain Euro-Office, which is based on the original ONLYOFFICE software developed by Ascensio System SIA. office-vir is not affiliated with, endorsed by, or sponsored by Ascensio System SIA or the Euro-Office contributors. ONLYOFFICE is a trademark of Ascensio System SIA. This notice grants no right to use any of their names, logos, or trademarks.

## License of a release

The source in this repository that office-vir's own contributors wrote is licensed under `(MIT OR CC0-1.0)`. See `LICENSE-MIT` and `LICENSE-CC0` in <https://github.com/electrovir/office-vir>.

Euro-Office and office-vir's modifications to it are distributed under the GNU Affero General Public License version 3 only, with the additional terms that Euro-Office and Ascensio System SIA state under its section 7. The full text is in `LICENSE-AGPL`, which ships inside every release asset beside this file. There is no warranty, as sections 15 and 16 of that license say. A release runs Euro-Office's server inside office-vir's own server program, so that program as distributed in a release is under the same license, while its source stays available under `(MIT OR CC0-1.0)`. office-vir's own browser pages are separate works that ship alongside it. They and the other software listed below keep their own licenses.

The illustrations, icon sets, and technical writing inside Euro-Office's editors are licensed under the Creative Commons Attribution-ShareAlike 4.0 International license: <https://creativecommons.org/licenses/by-sa/4.0/legalcode>.

## This is a modified version

office-vir releases are modified versions of Euro-Office 9.3.8. office-vir's contributors made these modifications, first released in December 2026. The dated record of every change is this repository's commit history: <https://github.com/electrovir/office-vir/commits>.

-   The server's database, message queue, and publish/subscribe services are replaced with in-process substitutes (`src/server/shims`, `src/server/module-shims.ts`).
-   The server and converter run inside office-vir's own Node.js processes, behind office-vir's sign-in, routing, and document storage.
-   The build version is stamped into the server's `Common/sources/commondefines.js`, and the server's npm dependencies are installed into its folders.
-   The editors' `api.js` is generated from its template, and the editors' help pages are removed.
-   The desktop app's new-file templates are removed from the converter folder, and a `generate-fonts` program built from `src/generate-fonts.cpp` is added to it, linked against Euro-Office's `graphics` library.
-   Fonts, dictionaries, document formats, and document templates are redistributed unmodified.

`src/fetch-vendor.script.ts` and `src/build-release.script.ts` make every one of these changes, so they are the complete record of how a release differs from Euro-Office's own packages.

## Source code

-   office-vir, including the scripts that build a release: <https://github.com/electrovir/office-vir>. Each release's tag is the source of that release.
-   Euro-Office 9.3.8, tag `v9.3.8` in each repository: <https://github.com/Euro-Office/DocumentServer>, <https://github.com/Euro-Office/DesktopEditors>, <https://github.com/Euro-Office/server>, <https://github.com/Euro-Office/core>, <https://github.com/Euro-Office/sdkjs>, <https://github.com/Euro-Office/web-apps>, <https://github.com/Euro-Office/dictionaries>, <https://github.com/Euro-Office/document-formats>, <https://github.com/Euro-Office/document-templates>, and <https://github.com/Euro-Office/core-fonts>. `src/vendor-layout.ts` lists the exact commits and downloads.

## Other software in a release

-   **Euro-Office's own dependencies.** The `server` asset keeps Euro-Office's `LICENSE.txt`, `3rd-Party.txt`, `3DPARTY.md`, and `license/` folder, and each installed npm package keeps its own license file.
-   **Document templates.** The blank documents in `document-templates` are by Ascensio System SIA, licensed under the Apache License 2.0. See `document-templates/LICENSE` and `document-templates/AUTHORS.md`.
-   **Document formats.** From `Euro-Office/document-formats`, licensed under the Apache License 2.0.
-   **Dictionaries.** Each language folder in the `dictionaries` asset carries the license files its authors provide.
-   **Fonts.** The `core-fonts` asset is `Euro-Office/core-fonts`, unmodified. Each font family is under its own license, in its folder where Euro-Office ships one and in the font files' own metadata otherwise.
-   **npm packages in the `app` asset.** Their licenses are in `THIRD-PARTY-LICENSES.txt` inside that asset. That file covers every npm package that office-vir's own code depends on, including ones whose code the build leaves out of the asset.

<!-- cspell:word commondefines DPARTY -->
