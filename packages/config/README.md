# @office-vir/config

Types and validation for [office-vir](https://www.npmjs.com/package/office-vir) config files: the file `office-vir --config` reads.

## Install

```sh
npm i -D @office-vir/config
```

## Usage

Type a TypeScript config file with `OfficeVirConfig`. Every setting is optional.

```ts
import {type OfficeVirConfig} from '@office-vir/config';

export default {
    port: 8231,
    dataDir: 'shared-office',
    httpsCert: 'certs/office.crt',
} satisfies OfficeVirConfig;
```

Relative paths are relative to the config file. `officeVirConfigShape` is the `object-shape-tester` shape that office-vir validates the file with.
