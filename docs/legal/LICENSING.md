# Licensing — what changed, what did not

Status: effective with the GitHub professionalization publication on the
Phase 4C.1 branch (December 2026).

## Current project license

First-party code and documentation in this repository are licensed under
the **PolyForm Noncommercial License 1.0.0** (see root `LICENSE`).

Commercial use is **prohibited** under this license. Permitted uses are
noncommercial purposes as defined by the license terms, including:

- personal use for research, experiment, testing, personal study, private
  entertainment, hobby projects, amateur pursuits, or religious observance,
  without any anticipated commercial application; and
- use by charitable organizations, educational institutions, public
  research organizations, public safety or health organizations,
  environmental protection organizations, and government institutions,
  regardless of funding source.

Attribution: redistributions must carry these terms (or their URL) and the
`Required Notice:` copyright line from `LICENSE`.

Commercial licensing enquiries: commercial use requires a separate written
license from the copyright holder. Contact the repository owner via GitHub
(<https://github.com/alrazihi>) — do not assume permission from silence.

## What did not change: prior MIT grants

Before this change the project was published under the MIT License
(`Copyright (c) 2021 Towfik Alrazihi`; preserved verbatim in
`docs/legal/PREVIOUS_LICENSE_MIT.txt`).

A license change applied by the copyright holder governs copies obtained
from the change onward. It does **not** retroactively revoke rights
already granted: anyone who received a copy of this software under MIT
(for example from commits published before this change, up to and
including the Phase 4C.1 implementation commits `a5bd77f`..`1435c8e`)
retains the MIT permissions for that copy, subject to MIT's terms.
Conversely, copies obtained from this commit onward are offered only
under PolyForm Noncommercial 1.0.0. If you are unsure which terms cover
your copy, check the `LICENSE` file in the tree you received.

## Ownership / relicensing basis (reviewed at publication)

- The previous `LICENSE` identified a single copyright holder:
  Towfik Alrazihi (2021).
- Git history review: every commit in the repository (60 commits,
  including all Phase 4C.1 commits) is authored by Towfik Alrazihi
  (identity variants: `Towfik Alrazihi <tawfikalrazihi@gmail.com>`,
  `Towfik Alrazihi <i.tow.2011@gmail.com>`, `mac mac <tawfikalrazihi@g,ail.com>`).
  No other contributor authorship was found.
- On that evidence the holder applied the new license to first-party
  works only. No claim is made over third-party components.

## Third-party components

Third-party dependencies and assets are **not** relicensed by the project
license and no blanket restriction is placed on them. Each remains under
its own license; see `docs/legal/THIRD_PARTY_LICENSES.md` for the
inventory generated at publication (194 npm packages, plus notes on
jszip's dual-license election — MIT option used — sharp/libvips, and the
locally-held, unpublished tessdata file). All upstream copyright notices
in dependency packages must be preserved as required by their licenses.
