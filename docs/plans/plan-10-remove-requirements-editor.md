# Remove the Requirements editor

## Intent and scope

Remove the Requirements Activity Bar, sidebar, clarification editor, commands,
assets and code used only by that feature. Keep Agent Studio's requirement
reading and comparison capabilities, its existing workflow step IDs and sample.
Leave users' existing clarification documents and configuration files untouched.

## Approaches

- Hide the UI but keep the complete editor implementation: smaller edit, but
  retains the feature's unused code and dependencies.
- Extract the parser and Git helper needed by Studio, then remove the editor:
  a larger change that removes the unused feature while preserving Studio.

The second approach is the implementation choice. Preserve the existing parsing
and Git behavior rather than introducing a new format or workflow migration.

## Implementation and validation

Move only the parsing and helper functions Studio needs, along with their
necessary dependencies, into Studio-owned code. Remove feature registration,
UI, assets, feature-specific tests and obsolete current documentation; keep
historical changelog entries. Update activation, packaging, CI and verification
references. Retain parser coverage and test existing Studio workflows, including
Markdown and RST parsing, Git revisions and incomplete input. Run the repository
verification checks applicable to the resulting changes. Live VS Code behavior
requires a separate manual check.

## Risks

Extraction could subtly change parsing or Git behavior, or leave registration and
package references dangling. Existing Studio workflow integration tests and
activation, UI and packaging checks must cover those boundaries.

## Execution plan

1. Update activation coverage to assert that Requirements views, editor and
   commands are absent, while Studio remains registered. Run it to see the
   current registration fail the new assertion.
2. Extract `requirementsIn`, its text helpers, size limits and `git` into
   Studio-owned modules. Preserve existing parser and Studio integration tests,
   including Markdown, RST, Git revisions and incomplete catalogs.
3. Remove the editor, sidebar, manifest contributions, webview and associated
   tests and assets. Update activation tests, UI scripts, CI and feature maps.
4. Update current documentation and the upcoming changelog; preserve historical
   changelog entries and all user data. Check the packaged extension and run
   compile, lint, smoke tests and UI tests using the repository verification
   workflow. Report any checks that cannot be run.
