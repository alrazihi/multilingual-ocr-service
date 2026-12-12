# Third-Party License Inventory

Generated from the installed dependency tree (`node_modules/*/package.json`)
at the Phase 4C.1 publication point. Direct dependencies from `package.json`
are marked ★. Every package below remains under **its own** license; listing
here is attribution/inventory only and grants no rights. The project license
(`LICENSE`, PolyForm Noncommercial 1.0.0) applies to first-party code only
and does not replace or restrict these third-party licenses.

Non-npm third-party assets:

- `eng.traineddata` (local, git-ignored via `*traineddata*`, **not published**):
  upstream tessdata (Apache-2.0). Tesseract.js loads language data at runtime
  from its own distribution under its license terms.

Dual-license elections by this project:

- `jszip` is declared `(MIT OR GPL-3.0-or-later)`; this project uses it under
  the **MIT** option. The GPL option is not elected.
- `sharp` is Apache-2.0; its prebuilt native binaries (`@img/*`) bundle
  libvips under LGPL-3.0-or-later for the native library itself. No claim is
  made over libvips; binary redistribution terms follow upstream.

Total packages inventoried: 194 (19 direct).

| Package | Version | License (as declared) | Direct |
|---|---|---|---|
| @img/sharp-win32-x64 | 0.33.5 | Apache-2.0 AND LGPL-3.0-or-later |  |
| @pdf-lib/standard-fonts | 1.0.0 | MIT |  |
| @pdf-lib/upng | 1.0.1 | MIT |  |
| @types/node | 18.19.130 | MIT |  |
| @types/ssh2 | 1.15.6 | MIT |  |
| @xmldom/xmldom | 0.8.15 | MIT |  |
| accepts | 1.3.8 | MIT |  |
| adm-zip | 0.6.1 | MIT | ★ |
| anymatch | 3.1.3 | ISC |  |
| append-field | 1.0.0 | MIT |  |
| argparse | 3.0.4 | PSF-2.0 |  |
| array-flatten | 1.1.1 | MIT |  |
| asn1 | 0.2.6 | MIT |  |
| balanced-match | 4.0.4 | MIT |  |
| base64-js | 1.5.1 | MIT |  |
| basic-auth | 2.0.1 | MIT |  |
| bcrypt-pbkdf | 1.0.2 | BSD-3-Clause |  |
| binary-extensions | 2.3.0 | MIT |  |
| bmp-js | 0.1.0 | MIT |  |
| body-parser | 1.20.9 | MIT |  |
| brace-expansion | 5.1.4 | MIT |  |
| braces | 3.0.3 | MIT |  |
| buffer-equal-constant-time | 1.0.1 | BSD-3-Clause |  |
| buffer-from | 1.1.2 | MIT |  |
| busboy | 1.6.0 | MIT |  |
| bytes | 3.1.2 | MIT |  |
| call-bind-apply-helpers | 1.0.2 | MIT |  |
| call-bound | 1.0.4 | MIT |  |
| chokidar | 3.6.0 | MIT |  |
| color | 4.2.3 | MIT |  |
| color-convert | 2.0.1 | MIT |  |
| color-name | 1.1.4 | MIT |  |
| color-string | 1.9.1 | MIT |  |
| concat-stream | 2.0.0 | MIT |  |
| content-disposition | 0.5.4 | MIT |  |
| content-type | 1.0.5 | MIT |  |
| cookie | 0.7.2 | MIT |  |
| cookie-signature | 1.0.7 | MIT |  |
| core-util-is | 1.0.3 | MIT |  |
| cors | 2.8.6 | MIT | ★ |
| debug | 2.6.9 | MIT |  |
| depd | 2.0.0 | MIT |  |
| destroy | 1.2.0 | MIT |  |
| detect-libc | 2.1.2 | Apache-2.0 |  |
| dingbat-to-unicode | 1.0.2 | BSD-2-Clause |  |
| dotenv | 16.6.1 | BSD-2-Clause | ★ |
| duck | 0.1.12 | BSD |  |
| dunder-proto | 1.0.1 | MIT |  |
| ecdsa-sig-formatter | 1.0.11 | Apache-2.0 |  |
| ee-first | 1.1.1 | MIT |  |
| encodeurl | 2.0.0 | MIT |  |
| es-define-property | 1.0.1 | MIT |  |
| es-errors | 1.3.0 | MIT |  |
| es-object-atoms | 1.1.2 | MIT |  |
| escape-html | 1.0.3 | MIT |  |
| etag | 1.8.1 | MIT |  |
| express | 4.22.2 | MIT | ★ |
| express-rate-limit | 7.5.1 | MIT | ★ |
| fill-range | 7.1.1 | MIT |  |
| finalhandler | 1.3.2 | MIT |  |
| forwarded | 0.2.0 | MIT |  |
| fresh | 0.5.2 | MIT |  |
| function-bind | 1.1.2 | MIT |  |
| get-intrinsic | 1.3.0 | MIT |  |
| get-proto | 1.0.1 | MIT |  |
| glob-parent | 5.1.2 | ISC |  |
| gopd | 1.2.0 | MIT |  |
| has-flag | 3.0.0 | MIT |  |
| has-symbols | 1.1.0 | MIT |  |
| hasown | 2.0.4 | MIT |  |
| helmet | 7.2.0 | MIT | ★ |
| http-errors | 2.0.1 | MIT |  |
| iconv-lite | 0.4.24 | MIT |  |
| idb-keyval | 6.3.0 | Apache-2.0 |  |
| ignore-by-default | 1.0.1 | ISC |  |
| immediate | 3.0.6 | MIT |  |
| inherits | 2.0.4 | ISC |  |
| ipaddr.js | 1.9.1 | MIT |  |
| is-arrayish | 0.3.4 | MIT |  |
| is-binary-path | 2.1.0 | MIT |  |
| is-electron | 2.2.2 | MIT |  |
| is-extglob | 2.1.1 | MIT |  |
| is-glob | 4.0.3 | MIT |  |
| is-number | 7.0.0 | MIT |  |
| is-url | 1.2.4 | MIT |  |
| isarray | 1.0.0 | MIT |  |
| jsonwebtoken | 9.0.3 | MIT | ★ |
| jszip | 3.10.2 | (MIT OR GPL-3.0-or-later) | ★ |
| jwa | 2.0.1 | MIT |  |
| jws | 4.0.1 | MIT |  |
| lie | 3.3.0 | MIT |  |
| lodash.includes | 4.3.0 | MIT |  |
| lodash.isboolean | 3.0.3 | MIT |  |
| lodash.isinteger | 4.0.4 | MIT |  |
| lodash.isnumber | 3.0.3 | MIT |  |
| lodash.isplainobject | 4.0.6 | MIT |  |
| lodash.isstring | 4.0.1 | MIT |  |
| lodash.once | 4.1.1 | MIT |  |
| lop | 0.4.2 | BSD-2-Clause |  |
| mammoth | 1.13.1 | BSD-2-Clause | ★ |
| math-intrinsics | 1.1.0 | MIT |  |
| media-typer | 0.3.0 | MIT |  |
| merge-descriptors | 1.0.3 | MIT |  |
| methods | 1.1.2 | MIT |  |
| mime | 1.6.0 | MIT |  |
| mime-db | 1.52.0 | MIT |  |
| mime-types | 2.1.35 | MIT |  |
| minimatch | 10.2.6 | BlueOak-1.0.0 |  |
| morgan | 1.12.1 | MIT | ★ |
| ms | 2.0.0 | MIT |  |
| multer | 2.5.0 | MIT | ★ |
| nan | 2.30.0 | MIT |  |
| negotiator | 0.6.3 | MIT |  |
| node-cron | 4.6.0 | ISC | ★ |
| node-ensure | 0.0.0 | MIT |  |
| node-fetch | 2.7.0 | MIT |  |
| nodemon | 3.1.14 | MIT | ★ |
| normalize-path | 3.0.0 | MIT |  |
| object-assign | 4.1.1 | MIT |  |
| object-inspect | 1.13.4 | MIT |  |
| on-finished | 2.4.1 | MIT |  |
| on-headers | 1.1.0 | MIT |  |
| opencollective-postinstall | 2.0.3 | MIT |  |
| option | 0.2.4 | BSD-2-Clause |  |
| pako | 1.0.11 | (MIT AND Zlib) |  |
| parseurl | 1.3.3 | MIT |  |
| path-to-regexp | 0.1.13 | MIT |  |
| pdf-lib | 1.17.1 | MIT | ★ |
| pdf-parse | 1.1.4 | MIT | ★ |
| pg | 8.23.1 | MIT | ★ |
| pg-cloudflare | 1.4.1 | MIT |  |
| pg-connection-string | 2.14.1 | MIT |  |
| pg-int8 | 1.0.1 | ISC |  |
| pg-pool | 3.14.0 | MIT |  |
| pg-protocol | 1.16.1 | MIT |  |
| pg-types | 2.2.0 | MIT |  |
| pgpass | 1.0.5 | MIT |  |
| picomatch | 2.3.2 | MIT |  |
| postgres-array | 2.0.0 | MIT |  |
| postgres-bytea | 1.0.1 | MIT |  |
| postgres-date | 1.0.7 | MIT |  |
| postgres-interval | 1.2.0 | MIT |  |
| process-nextick-args | 2.0.1 | MIT |  |
| proxy-addr | 2.0.8 | MIT |  |
| pstree.remy | 1.1.8 | MIT |  |
| qs | 6.16.3 | BSD-3-Clause |  |
| range-parser | 1.2.1 | MIT |  |
| raw-body | 2.5.3 | MIT |  |
| readable-stream | 2.3.8 | MIT |  |
| readdirp | 3.6.0 | MIT |  |
| regenerator-runtime | 0.13.11 | MIT |  |
| safe-buffer | 5.2.1 | MIT |  |
| safer-buffer | 2.1.2 | MIT |  |
| semver | 7.8.5 | ISC |  |
| send | 0.19.2 | MIT |  |
| serve-static | 1.16.3 | MIT |  |
| setimmediate | 1.0.5 | MIT |  |
| setprototypeof | 1.2.0 | ISC |  |
| sharp | 0.33.5 | Apache-2.0 | ★ |
| side-channel | 1.1.1 | MIT |  |
| side-channel-list | 1.0.1 | MIT |  |
| side-channel-map | 1.0.1 | MIT |  |
| side-channel-weakmap | 1.0.2 | MIT |  |
| simple-swizzle | 0.2.4 | MIT |  |
| simple-update-notifier | 2.0.0 | MIT |  |
| split2 | 4.2.0 | ISC |  |
| ssh2 | 1.17.0 | MIT |  |
| ssh2-sftp-client | 13.0.1 | Apache-2.0 | ★ |
| statuses | 2.0.2 | MIT |  |
| streamsearch | 1.1.0 | MIT |  |
| string_decoder | 1.1.1 | MIT |  |
| supports-color | 5.5.0 | MIT |  |
| tesseract.js | 5.1.1 | Apache-2.0 | ★ |
| tesseract.js-core | 5.1.1 | Apache-2.0 |  |
| to-regex-range | 5.0.1 | MIT |  |
| toidentifier | 1.0.1 | MIT |  |
| touch | 3.1.1 | ISC |  |
| tr46 | 0.0.3 | MIT |  |
| tweetnacl | 0.14.5 | Unlicense |  |
| type-is | 1.6.18 | MIT |  |
| typedarray | 0.0.6 | MIT |  |
| undefsafe | 2.0.5 | MIT |  |
| underscore | 1.13.8 | MIT |  |
| undici-types | 5.26.5 | MIT |  |
| unpipe | 1.0.0 | MIT |  |
| util-deprecate | 1.0.2 | MIT |  |
| utils-merge | 1.0.1 | MIT |  |
| vary | 1.1.2 | MIT |  |
| wasm-feature-detect | 1.9.0 | Apache-2.0 |  |
| webidl-conversions | 3.0.1 | BSD-2-Clause |  |
| whatwg-url | 5.0.0 | MIT |  |
| xmlbuilder | 10.1.1 | MIT |  |
| xtend | 4.0.2 | MIT |  |
| zlibjs | 0.3.1 | MIT |  |
