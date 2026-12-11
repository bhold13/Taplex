# Sites source synchronization

Verified December 11, 2026 through the Sites connector:

- Site: TapLex, `appgprj_6a57c3a4bc488191a590aa783ba9f836`.
- Public domain: https://taplex.co.
- Published version: 102.
- Exact source: `0691f985ae34e2e6e8636ad6b935e631981b5d8a`.
- Deployment: `appgdep_6af52da1f4708191b7f55f9d6b2a7f90`, status `succeeded`.
- Source retrieved through the Sites source workflow into an ignored working checkout, then copied into `sites-live/`.

The baseline includes 363 source files. Local additions provide portable commands, setup documentation, a key-only configuration template, and refreshed Worker types. Existing Windows `cross-env` support was retained. Older prototype files and the separate unfinished `work/taplex-sites-nfc-demo/` checkout were preserved. Extra legacy starter examples/assets remain in `sites-live/`; they are not evidence of published features.

## Future refresh

1. Confirm the exact Site and published version through Sites. Latest saved source may differ from the published version; check its deployment before claiming parity.
2. Retrieve source through the current Sites skill and source helper. Keep temporary repository credentials in memory and pass through hidden stdin only.
3. Record the full source SHA. Compare against this baseline and review local edits before copying files. Keep unfinished work separate.
4. Preserve local launch scripts and documentation. Review deleted/renamed upstream files; do not use a destructive folder mirror over local runtime data.
5. Review source for secrets and private data. Exclude `.dev.vars`, `.env`, `.wrangler/`, `.sites-runtime/`, `node_modules/`, `dist/`, and private exports.
6. Run typecheck, Worker type check, lint, build, and the full test suite. Record failures and limits honestly.
7. Push reviewed source and documentation to GitHub. GitHub synchronization does not itself verify a new Sites release. Publishing, changing runtime secrets, or changing production data is a separate action.

This refresh does not deploy, modify production data, change DNS, or change Site access.
