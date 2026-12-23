# <img src="landing/favicon.svg" width="32" alt="" /> office-vir

Run a shared office suite on your own Mac or Linux server. Edit Word documents, Excel spreadsheets, PowerPoint presentations, and Markdown files together in a browser. The server stores the files in a folder you control.

![The office-vir dashboard, listing folders and files with who has each one open](screenshots/home.png)

| Documents                                                                                                        | Spreadsheets                                                                         |
| ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| ![A Word document that two people are editing, with the other person's cursor labeled](screenshots/document.png) | ![An Excel spreadsheet with a budget table and a chart](screenshots/spreadsheet.png) |

| Presentations                                                                                          | Markdown                                                                                 |
| ------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| ![A PowerPoint presentation with slide thumbnails beside the open slide](screenshots/presentation.png) | ![A Markdown file with its rendered preview beside the editor](screenshots/markdown.png) |

## Get started

Install Node.js 24.6 or newer on an Apple silicon Mac or a Linux machine with an x64 or ARM64 processor. Run these commands on the server, one at a time.

```sh
npx office-vir
npx --package=office-vir office-vir-add-user --name alice
```

The first command installs office-vir and starts it in the background. The second prompts for a password. Sign in at [localhost:8000](http://localhost:8000) and choose **New** or **Upload**.

See the [server guide](packages/office-vir/README.md) for HTTPS, custom ports, user accounts, file storage, and stopping the server. Configure HTTPS before signing in from another device.

## Licenses

The code in this repository is licensed `(MIT OR CC0-1.0)`. A running office-vir also contains [Euro-Office](https://github.com/Euro-Office), which is licensed AGPL-3.0 and is based on the original ONLYOFFICE software by Ascensio System SIA. `npx office-vir` downloads it as part of an office-vir release, together with office-vir's modifications to it under the same license. office-vir is not affiliated with Euro-Office or ONLYOFFICE. See the [notices](packages/server/NOTICE.md) for what a release changes, where its source code is, and the licenses of the other software in it.

## Development

The [npm package](packages/office-vir) installs and launches releases. The [server package](packages/server) contains the dashboard, editing services, and release build. The [config package](packages/config) holds the types for config files.

To run the checks from the repository root, install the locked dependencies and the Chromium browser used by the integration test.

```sh
npm ci
npm run init
npx playwright install chromium
npm run test:all
```

Tests use the [blank document templates](packages/server/document-templates/new/default) in the repository. Running the full editors from source also requires Euro-Office assets. On an Apple silicon Mac, run the following from the repository root.

```sh
cd packages/server
npm run fetch-vendor
npm run add-user -- --name alice --data-dir ../../.not-committed/data
npm start -- --data-dir ../../.not-committed/data
```

The full asset download uses macOS tools to extract resources from the desktop app. Linux users can run the packaged release directly.
