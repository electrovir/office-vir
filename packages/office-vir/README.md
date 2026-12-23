# office-vir

Host a shared document library on your own computer. People with an account open and edit the same documents, spreadsheets, presentations, and Markdown files in their browser.

## Install and start

Use Node.js 24.6 or newer with npm on macOS (Apple silicon) or Linux (x64 or ARM64). Run this command on the computer that will store your documents.

```sh
npx office-vir
```

The first run downloads the server and prepares font previews. The launcher runs in the background and opens the sign-in page. If the browser doesn't open, visit [http://localhost:8000](http://localhost:8000) on the server. With HTTPS configured, use [https://localhost:8000](https://localhost:8000) or the hostname on your certificate.

Running the command again opens the running server. The launcher checks for updates and switches versions when no documents are open. To check right away, or to see what it is checking or downloading, an admin can click their initial in the top right, then choose **Settings**.

## Create accounts

After the first start, create your own account in the terminal on the server. Replace `alice` with the login name you want.

```sh
npx --package=office-vir office-vir-add-user --name alice
```

Enter a password when prompted, then sign in. The first account is an admin. To add more people, click your initial in the top right to open the settings, then choose **Users**. Each person has one of these roles, which an admin can change there. Admins can also reset passwords and remove people.

-   **Admin**: edits every file, adds and removes users, and changes their roles and passwords.
-   **Normal**: edits every file.
-   **Restricted**: opens every file, but only edits, renames, moves, or trashes files they own, which are the ones they created. A folder counts as theirs only when they own it and everything in it. Renaming or moving their file still updates links to it in other users' markdown documents.

Files that were put in the data folder by hand, or were there before roles existed, belong to the first admin, so restricted users can only open them. Changing someone's role signs them out. Removing someone keeps their files, which then belong to the first admin too.

Resetting someone's password also signs them out. If no admin can sign in, run the command again with an admin's name to set a new password.

## Serve over HTTPS

Configure HTTPS before signing in over the network. Without a certificate, office-vir serves plain HTTP. Use a certificate for the hostname your users visit and put its private key beside it with the same base name and a `.key` extension.

For example, with `office.crt` and `office.key` in the same directory, start the server with the following command.

```sh
npx office-vir --https-cert /path/to/office.crt
```

You can also set `HTTPS_CERT_PATH` to the certificate path. The command-line flag takes precedence. If a server is already running, stop it before changing its settings.

## Choose a port and data folder

The defaults are port `8000` and `~/.office-vir`. Use the same data folder when starting the server and managing accounts. Only one server runs at a time, because the installed converter keeps a single font list. Stop the running server before starting one with another data folder.

```sh
npx office-vir --port 8231 --data-dir "$HOME/shared-office"
npx --package=office-vir office-vir-add-user --data-dir "$HOME/shared-office" --name alice
```

## Use a config file

Instead of repeating flags, put the settings in a file and pass it with `--config`. Both commands accept it. The file sets `port`, `dataDir`, and `httpsCert`, all optional. It can be JSON, YAML, TOML, JavaScript, or TypeScript. JavaScript and TypeScript files default export the settings.

```json
{
    "dataDir": "shared-office",
    "httpsCert": "certs/office.crt",
    "port": 8231
}
```

```sh
npx office-vir --config /path/to/office.json
npx --package=office-vir office-vir-add-user --config /path/to/office.json --name alice
```

Relative paths in the file are relative to the file. A flag overrides the same setting in the file.

For a typed TypeScript config, install [`@office-vir/config`](https://www.npmjs.com/package/@office-vir/config) beside the file.

```ts
import {type OfficeVirConfig} from '@office-vir/config';

export default {
    port: 8231,
    dataDir: 'shared-office',
} satisfies OfficeVirConfig;
```

## Work with files

-   Choose **New** to create a document, spreadsheet, presentation, Markdown file, or folder.
-   Drag files onto the dashboard or choose **Upload**. Supported extensions are `.docx`, `.xlsx`, `.pptx`, and `.md`.
-   Click a file to see its details, such as its size, owner, and dates.
-   Double-click a file to open it in a new tab. Open the same file in another account to collaborate.
-   In list view, click a folder's arrow to expand it or double-click the folder to enter it.
-   Drag a file or folder onto another folder to move it. To move it out, drag it onto a folder in the path above the list.
-   Right-click a file to download, rename, move, or trash it. Close open documents before moving them.
-   In Markdown, use **Preview** to see the rendered text beside the editor and **PDF** to download a copy.

The data folder contains the shared files in `documents/` and deleted items in `trash/`. Keep the rest of the folder private because it also contains account data and server secrets.

## Stop or troubleshoot

Close the editors, then read the launcher's process ID from `server.lock` in the data folder. For the default folder, run the following.

```sh
cat ~/.office-vir/server.lock
```

Confirm the process belongs to the office-vir launcher with `ps -p PID -o command=`, replacing `PID` with that number. Run `kill PID` with the same number to stop the launcher and its server.

Check `launcher.log` in the data folder if startup fails. At startup and once a minute, the launcher checks whether the log has reached 5 MiB. When it does, the launcher saves the latest 5 MiB as `launcher.log.1`, replacing the previous backup, and clears the active log.

## Licenses

This package is licensed `(MIT OR CC0-1.0)`. The server it downloads contains [Euro-Office](https://github.com/Euro-Office), which is licensed AGPL-3.0 and is based on the original ONLYOFFICE software by Ascensio System SIA. The modifications office-vir makes to it are under the same license. office-vir is not affiliated with Euro-Office or ONLYOFFICE. See the [notices](https://github.com/electrovir/office-vir/blob/HEAD/packages/server/NOTICE.md) for what a release changes, where its source code is, and the licenses of the other software in it. A running server shows the same notices under **About and licenses** in the settings.
