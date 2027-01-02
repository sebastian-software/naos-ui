# Changelog

## [2.2.2](https://github.com/sebastian-software/naos-ui/compare/naos-ui-v2.2.1...naos-ui-v2.2.2) (2027-01-02)


### Bug Fixes

* **compiler:** let libraries type the tag of a subclassed `define: false` component ([#678](https://github.com/sebastian-software/naos-ui/issues/678)) ([3b8d87f](https://github.com/sebastian-software/naos-ui/commit/3b8d87ff517a576b6ae3c8d547e73fa8280147db))

## [2.2.1](https://github.com/sebastian-software/naos-ui/compare/naos-ui-v2.2.0...naos-ui-v2.2.1) (2027-01-01)


### Bug Fixes

* **deps:** update OXC to 0.165.1 and refresh the lockfiles ([#675](https://github.com/sebastian-software/naos-ui/issues/675)) ([36dc712](https://github.com/sebastian-software/naos-ui/commit/36dc712e421d66ccf4daa148be24d870e6e56cd4))
* **primitives:** describe a popover only by a plain message ([#669](https://github.com/sebastian-software/naos-ui/issues/669)) ([a0ec4ee](https://github.com/sebastian-software/naos-ui/commit/a0ec4ee96d128fdf4ed0374249376400844af2cd))
* **primitives:** keep the hover card open while the pointer moves onto it ([#667](https://github.com/sebastian-software/naos-ui/issues/667)) ([86811a2](https://github.com/sebastian-software/naos-ui/commit/86811a2543ada4e319e7235a3d82231359818c54)), refs [#657](https://github.com/sebastian-software/naos-ui/issues/657)
* **primitives:** return focus to the trigger when an overlay closes around it ([#668](https://github.com/sebastian-software/naos-ui/issues/668)) ([22a14ca](https://github.com/sebastian-software/naos-ui/commit/22a14ca780f0e4767dbffe85d9efad5d2f9563e4))
* **primitives:** show the highlighted menu item in forced colors ([#670](https://github.com/sebastian-software/naos-ui/issues/670)) ([9a8ca0d](https://github.com/sebastian-software/naos-ui/commit/9a8ca0d0a7e0398b02106ff20e9d0ada8e153461)), refs [#662](https://github.com/sebastian-software/naos-ui/issues/662)
* **site:** dock the header at the top edge on iOS ([#674](https://github.com/sebastian-software/naos-ui/issues/674)) ([4c0befc](https://github.com/sebastian-software/naos-ui/commit/4c0befc283edcb278341c3f153a0143b9619f08e))
* **virtual:** let smooth jumps to the end of a list arrive and stay there ([#672](https://github.com/sebastian-software/naos-ui/issues/672)) ([276c067](https://github.com/sebastian-software/naos-ui/commit/276c067b47b0f8270b30d9da305dc74dd7e1f883))

## [2.2.0](https://github.com/sebastian-software/naos-ui/compare/naos-ui-v2.1.1...naos-ui-v2.2.0) (2027-01-01)


### Features

* **core:** accept constants, feeds and menus for virtual lists ([#638](https://github.com/sebastian-software/naos-ui/issues/638)) ([d8529e0](https://github.com/sebastian-software/naos-ui/commit/d8529e03d84d3b6534ea1e21d8c8a5c7d6133226))
* **core:** jump to any row of a virtual list through its ref ([#640](https://github.com/sebastian-software/naos-ui/issues/640)) ([1d87000](https://github.com/sebastian-software/naos-ui/commit/1d87000ebf2be4452d7df2f89c3b61689a9b13a8))
* **core:** let virtual lists scroll sideways ([#644](https://github.com/sebastian-software/naos-ui/issues/644)) ([87b7497](https://github.com/sebastian-software/naos-ui/commit/87b7497d3a90d474dcd7a256025846479e9f9d51))
* **core:** move formControl() to Preview and reject setup calls the compiler dropped ([#631](https://github.com/sebastian-software/naos-ui/issues/631)) ([c6f8704](https://github.com/sebastian-software/naos-ui/commit/c6f870427c996aaffc69f1a09594cbbf6590b959))
* **data:** skip refetching data that is still fresh ([#654](https://github.com/sebastian-software/naos-ui/issues/654)) ([9c38642](https://github.com/sebastian-software/naos-ui/commit/9c386421f884f5467f3bcc4debcbfd5988196ca4))
* **motion:** promote to Preview, deprecate token helpers, widen motionTokens types ([#629](https://github.com/sebastian-software/naos-ui/issues/629)) ([336ad6e](https://github.com/sebastian-software/naos-ui/commit/336ad6e4975e8d0c296f041d31f46064a873e5f6))
* **testing:** promote to Preview, reject misspelled and mistyped props in mount() ([#630](https://github.com/sebastian-software/naos-ui/issues/630)) ([f66e77b](https://github.com/sebastian-software/naos-ui/commit/f66e77b6c945c233b9e356c319669dcd1aae4de1))
* **unplugin:** support Rolldown and tsdown, drop every bundler except Rollup and Vite ([#626](https://github.com/sebastian-software/naos-ui/issues/626)) ([c5347b5](https://github.com/sebastian-software/naos-ui/commit/c5347b5ee7cba8aafaf7de8f9e7e0625ff31c16b))
* **virtual:** keep rows clear of sticky headers when a list jumps to them ([#664](https://github.com/sebastian-software/naos-ui/issues/664)) ([1cf8b4c](https://github.com/sebastian-software/naos-ui/commit/1cf8b4ccf0501ae219e5160ce3fa8500df0aa3cd))
* **virtual:** keep the reader's place when rows change above it ([#639](https://github.com/sebastian-software/naos-ui/issues/639)) ([008e8f6](https://github.com/sebastian-software/naos-ui/commit/008e8f6d1a62d7d28ad71ea16711a3e57ad5f502))
* **virtual:** remove horizontalContainerDriver(), resolveScroller() and computeVirtualSegments() ([#637](https://github.com/sebastian-software/naos-ui/issues/637)) ([189f37c](https://github.com/sebastian-software/naos-ui/commit/189f37c29c0496573bfafbbf28e467b3c18c9709))


### Bug Fixes

* **compiler:** update list rows when their branch opens again ([#655](https://github.com/sebastian-software/naos-ui/issues/655)) ([4412df3](https://github.com/sebastian-software/naos-ui/commit/4412df3defb2dc5c776c5c2afcb1a29d208edb2e))
* **site:** dissolve the page above the floating header ([#635](https://github.com/sebastian-software/naos-ui/issues/635)) ([a2e6143](https://github.com/sebastian-software/naos-ui/commit/a2e61430c75490e44f25a0a2f0374850c78b2d5e))
* **site:** fill the strip behind the clock on iOS ([#642](https://github.com/sebastian-software/naos-ui/issues/642)) ([acdb741](https://github.com/sebastian-software/naos-ui/commit/acdb741323b022dc0693acd53cc0ddab4a43c70b))
* **virtual:** end smooth jumps at the row they were sent to ([#665](https://github.com/sebastian-software/naos-ui/issues/665)) ([dd380c2](https://github.com/sebastian-software/naos-ui/commit/dd380c2f2330572919f30647d6954dda253e131b))
* **virtual:** show the right rows in lists with CSS zoom ([#666](https://github.com/sebastian-software/naos-ui/issues/666)) ([d5ddd84](https://github.com/sebastian-software/naos-ui/commit/d5ddd84dcc6fc082fe4569b894800291ac8446aa))
* **virtual:** stop rows with margins or gaps from jumping and keep chats at their end ([#641](https://github.com/sebastian-software/naos-ui/issues/641)) ([b25ce3c](https://github.com/sebastian-software/naos-ui/commit/b25ce3cc9e4c3729a1f5b6ac19a9b98aa74681fe))


### Performance Improvements

* **compiler:** build closed Show branches when they first open ([#650](https://github.com/sebastian-software/naos-ui/issues/650)) ([c54ff76](https://github.com/sebastian-software/naos-ui/commit/c54ff760321a58a93e1881b8d23e047e15e0ed6a))
* **data:** keep list items that move when a list is refetched ([#648](https://github.com/sebastian-software/naos-ui/issues/648)) ([8f30799](https://github.com/sebastian-software/naos-ui/commit/8f30799f50f94fcde249927b5bebc037e25e6286))
* **data:** keep the rows of a paged window in place while it scrolls and reloads ([#651](https://github.com/sebastian-software/naos-ui/issues/651)) ([f6a9668](https://github.com/sebastian-software/naos-ui/commit/f6a9668da288c1e36cfc4a5a73d44ae2db08782b))
* **data:** make resource keys and idle entries cheap ([#647](https://github.com/sebastian-software/naos-ui/issues/647)) ([4f95fa2](https://github.com/sebastian-software/naos-ui/commit/4f95fa20801ac9c89c660ed79775acb17d33d9f6))
* **primitives:** close overlays without laying out the page in every frame ([#649](https://github.com/sebastian-software/naos-ui/issues/649)) ([505ee29](https://github.com/sebastian-software/naos-ui/commit/505ee29014cc5e6a1a69de9ee94ae04d578b52ef))
* **primitives:** close overlays without laying out the page in every frame ([#649](https://github.com/sebastian-software/naos-ui/issues/649)) ([118a94a](https://github.com/sebastian-software/naos-ui/commit/118a94abfe989e52a5c95eac69a97750117b4a7d))
* **primitives:** keep a burst of toasts from freezing the page ([#663](https://github.com/sebastian-software/naos-ui/issues/663)) ([552bf21](https://github.com/sebastian-software/naos-ui/commit/552bf2175692bb5803976ad5684f06231b773382))
* **primitives:** prepare menu items when a menu first opens ([#653](https://github.com/sebastian-software/naos-ui/issues/653)) ([e18f6ec](https://github.com/sebastian-software/naos-ui/commit/e18f6ec1cf2b637188fdd362ee2af5a2b158319a))
* **router:** keep layout data between child pages ([#652](https://github.com/sebastian-software/naos-ui/issues/652)) ([5440cbc](https://github.com/sebastian-software/naos-ui/commit/5440cbc2eec9c6073418bb2ca9039a366eba31b7))
* **router:** update many components at once without a quadratic scan ([#645](https://github.com/sebastian-software/naos-ui/issues/645)) ([dc2f431](https://github.com/sebastian-software/naos-ui/commit/dc2f431d8776a6def07ae867383b011f4b78ef19))
* **runtime:** stop rescanning for host ids and rewriting unchanged props ([#646](https://github.com/sebastian-software/naos-ui/issues/646)) ([5f6fb0e](https://github.com/sebastian-software/naos-ui/commit/5f6fb0e6806ac12b8105d19810043ee9183ea5ac))

## [2.1.1](https://github.com/sebastian-software/naos-ui/compare/naos-ui-v2.1.0...naos-ui-v2.1.1) (2026-12-31)


### Bug Fixes

* **unplugin:** keep production builds with ?inline CSS working ([#625](https://github.com/sebastian-software/naos-ui/issues/625)) ([3715c5b](https://github.com/sebastian-software/naos-ui/commit/3715c5b2fe9cc40be19e546bbd2541219d2f062c))

## [2.1.0](https://github.com/sebastian-software/naos-ui/compare/naos-ui-v2.0.1...naos-ui-v2.1.0) (2026-12-29)


### Features

* **compiler,runtime:** add bounded &lt;For keepAlive&gt; row retention and record Round 2 decisions ([#607](https://github.com/sebastian-software/naos-ui/issues/607)) ([7a8b7cb](https://github.com/sebastian-software/naos-ui/commit/7a8b7cb88fc02f5d45e1a12e08f5b68160a0c64a))
* **examples:** add localized DSD comparison and delayed-upgrade verification ([#605](https://github.com/sebastian-software/naos-ui/issues/605)) ([726090c](https://github.com/sebastian-software/naos-ui/commit/726090c672ad4912618ea4b34d0cdbe21c05305a))
* **primitives:** move overlay anchoring, transitions, and popover to native platform APIs ([#608](https://github.com/sebastian-software/naos-ui/issues/608)) ([17b0ae1](https://github.com/sebastian-software/naos-ui/commit/17b0ae1a842e153fd49fed40b6750d4f991d2196))
* **primitives:** render menus, tooltips, and hover cards in the top layer ([#604](https://github.com/sebastian-software/naos-ui/issues/604)) ([050f2a3](https://github.com/sebastian-software/naos-ui/commit/050f2a33dbf84d27d849c308addebc304bb485be))


### Bug Fixes

* **deps:** update @ui-sdk/core and @ui-sdk/web to 0.1.0-beta.26 ([#615](https://github.com/sebastian-software/naos-ui/issues/615)) ([56e89cf](https://github.com/sebastian-software/naos-ui/commit/56e89cfe43945970abd689a9a814eeed9c1389c5))
* **deps:** update dependency tsdown to v0.23.13 ([#620](https://github.com/sebastian-software/naos-ui/issues/620)) ([ae6d605](https://github.com/sebastian-software/naos-ui/commit/ae6d6050c9150a90a68537f375f4d7fb86f140bf))
* **deps:** update oxc compiler crates to 0.165.0 ([#621](https://github.com/sebastian-software/naos-ui/issues/621)) ([6e45b5a](https://github.com/sebastian-software/naos-ui/commit/6e45b5ae92aa927c08084810d638ac8347fbf50e))
* **deps:** update unplugin to 3.8.0 and rollup to 5.2.1 ([#616](https://github.com/sebastian-software/naos-ui/issues/616)) ([0af989a](https://github.com/sebastian-software/naos-ui/commit/0af989a34ab777362d09f771ea767dff12a5d327))

## [2.0.1](https://github.com/sebastian-software/naos-ui/compare/naos-ui-v2.0.0...naos-ui-v2.0.1) (2026-12-24)


### Bug Fixes

* **runtime:** read past form fields named like DOM properties ([#600](https://github.com/sebastian-software/naos-ui/issues/600)) ([e1e9b99](https://github.com/sebastian-software/naos-ui/commit/e1e9b9912c480b07b5f821de356c5de55cf03caa))
* **virtual:** keep scrollToIndex target across deferred post-render scrolls ([#598](https://github.com/sebastian-software/naos-ui/issues/598)) ([1e23387](https://github.com/sebastian-software/naos-ui/commit/1e23387cd8f2a3fae225c3d545b2dc0708d96b5a))


### Performance Improvements

* **compiler,runtime:** cut generated component code by 25% gzipped ([#592](https://github.com/sebastian-software/naos-ui/issues/592)) ([8cb179d](https://github.com/sebastian-software/naos-ui/commit/8cb179dbec1d9fc062b6fd2ac5de5cb6850bc89c))
* **compiler,runtime:** share form, hydration and host code in the runtime ([#596](https://github.com/sebastian-software/naos-ui/issues/596)) ([e4db63e](https://github.com/sebastian-software/naos-ui/commit/e4db63efd7f5b7c712b6506f2cfdd9b09800b030))
* **runtime:** find the parent component without searching form fields ([#599](https://github.com/sebastian-software/naos-ui/issues/599)) ([d8eff19](https://github.com/sebastian-software/naos-ui/commit/d8eff19608513bcfd889f17cae019c4acc40f599))

## [2.0.0](https://github.com/sebastian-software/naos-ui/compare/naos-ui-v1.3.0...naos-ui-v2.0.0) (2026-12-24)


### ⚠ BREAKING CHANGES

* **primitives:** @naos-ui/primitives no longer ships these 25 families, their subpath exports, or their naos-* elements: accordion (and accordion-item), avatar, button, button-group, checkbox, collapsible, combobox (and combobox-item), date-picker, editable, field, file-upload, listbox (and listbox-item), number-input, pin-input, progress, radio and radio-group, rating-group, segmented-control (and segmented-item), select (and select-item), slider, switch, tabs (with tab and tab-panel), tags-input, toggle, and toggle-group (and toggle-item). The 8 retained primitives are dialog, popover, dropdown, menu (with menu-item), context-menu, hover-card, tooltip, and toast (with toast-root). See docs/migration-2.md for replacements.
* **compiler:** Primitive props (string, number, boolean) no longer reflect JavaScript property writes or parent updates to host attributes by default. HTML attributes and setAttribute() still update the props. Components whose CSS, DOM queries or observers read a host attribute must opt in with `export const options = { reflect: ["name"] }` or `reflect: true` ([#573](https://github.com/sebastian-software/naos-ui/issues/573)).

### Features

* **compiler:** finalize 2.0.0 release readiness and explicit reflection contract ([#585](https://github.com/sebastian-software/naos-ui/issues/585)) ([afa330f](https://github.com/sebastian-software/naos-ui/commit/afa330fc646fe99d46fae0e7e2550868e801763f)), closes [#574](https://github.com/sebastian-software/naos-ui/issues/574) [#577](https://github.com/sebastian-software/naos-ui/issues/577) [#578](https://github.com/sebastian-software/naos-ui/issues/578) [#233](https://github.com/sebastian-software/naos-ui/issues/233)
* **primitives:** narrow @naos-ui/primitives to headless overlay, dialog, tooltip, and toast infrastructure ([#589](https://github.com/sebastian-software/naos-ui/issues/589)) ([c9c36f7](https://github.com/sebastian-software/naos-ui/commit/c9c36f79a4fce084cd48cd66323058a33357dd0b)), closes [#587](https://github.com/sebastian-software/naos-ui/issues/587)


### Bug Fixes

* **primitives,unplugin:** polish collection/overlay primitives and fix CSS fallback minifier ([#584](https://github.com/sebastian-software/naos-ui/issues/584)) ([9d19f3f](https://github.com/sebastian-software/naos-ui/commit/9d19f3fa186827830ceb5683e609bcbe22b44a3b)), closes [#581](https://github.com/sebastian-software/naos-ui/issues/581) [#582](https://github.com/sebastian-software/naos-ui/issues/582)
* **router,virtual,data:** serialize action loads and fix virtual/data edge cases ([#583](https://github.com/sebastian-software/naos-ui/issues/583)) ([9efa656](https://github.com/sebastian-software/naos-ui/commit/9efa656d981ecb57ee6049261b20c4764e99f763)), closes [#576](https://github.com/sebastian-software/naos-ui/issues/576) [#580](https://github.com/sebastian-software/naos-ui/issues/580)
* **runtime,compiler,primitives:** resolve 2.0 reflection, live-property, scheduler, and codegen bugs ([#586](https://github.com/sebastian-software/naos-ui/issues/586)) ([b5f79dd](https://github.com/sebastian-software/naos-ui/commit/b5f79dd72af296115b21f88b6aeb0b37fd3ded12)), closes [#575](https://github.com/sebastian-software/naos-ui/issues/575) [#579](https://github.com/sebastian-software/naos-ui/issues/579)
* **runtime,primitives:** forward parent open bindings to live overlay state ([#590](https://github.com/sebastian-software/naos-ui/issues/590)) ([fbed223](https://github.com/sebastian-software/naos-ui/commit/fbed22352ac55fce0c22344d26f2bd4a39709f9e)), closes [#587](https://github.com/sebastian-software/naos-ui/issues/587)
* **virtual:** resolve scaled-footer and scroller-detection edge cases ([#588](https://github.com/sebastian-software/naos-ui/issues/588)) ([f0f37e9](https://github.com/sebastian-software/naos-ui/commit/f0f37e924474e4266330792936d4dbe6b4128c6f)), closes [#521](https://github.com/sebastian-software/naos-ui/issues/521)


### Performance Improvements

* **compiler,runtime:** cut generated JS 12.9% with bitmask updates, direct reactive lowering, and array-first keyed lists ([#566](https://github.com/sebastian-software/naos-ui/issues/566)) ([3815ab5](https://github.com/sebastian-software/naos-ui/commit/3815ab5f4cf8e9c1528275ee1c077b4bc7a74119))
* **compiler,runtime:** delegate list row events and support pure helper calls ([#591](https://github.com/sebastian-software/naos-ui/issues/591)) ([fdb43b3](https://github.com/sebastian-software/naos-ui/commit/fdb43b368909b831cdf1cdbf3dd75e121e04ccc4))
* **compiler,vite,unplugin:** add compile mode for production DCE and minify ?inline CSS ([#571](https://github.com/sebastian-software/naos-ui/issues/571)) ([cc0e661](https://github.com/sebastian-software/naos-ui/commit/cc0e66112bdaa8b8942f0a3c823a05a8a3812bbe))
* **compiler:** add persistent N-API worker pool, async transforms, package caching, and CLI batching ([#560](https://github.com/sebastian-software/naos-ui/issues/560)) ([bd671e6](https://github.com/sebastian-software/naos-ui/commit/bd671e661afe80778c0fa566668fd7e32b166019))
* **compiler:** consolidate naos-core to a single OXC parse and drop redundant codegen passes ([#563](https://github.com/sebastian-software/naos-ui/issues/563)) ([0986fd9](https://github.com/sebastian-software/naos-ui/commit/0986fd91e1854ec4a4479ba96be2d63acafcd60f))
* **compiler:** wire sourcemap option through bindings, bundlers, and CLI ([#565](https://github.com/sebastian-software/naos-ui/issues/565)) ([60ed1ca](https://github.com/sebastian-software/naos-ui/commit/60ed1ca6df53a2742b6524cbc584b686e9f58f62))
* **data,data-convex:** eliminate subscription churn, redundant notifications, per-entry timers, and O(P^2) paging ([#567](https://github.com/sebastian-software/naos-ui/issues/567)) ([0048434](https://github.com/sebastian-software/naos-ui/commit/0048434e5fe22e3e15436357743ca9f1338a2221))
* **motion:** cut layout thrashing, off-screen FLIP work, and spring cost ([#568](https://github.com/sebastian-software/naos-ui/issues/568)) ([d2638c1](https://github.com/sebastian-software/naos-ui/commit/d2638c11a822b88583b0126c7624da8304474791))
* **primitives:** delegate compound collection hosts and drop per-instance observers ([#569](https://github.com/sebastian-software/naos-ui/issues/569)) ([92783b0](https://github.com/sebastian-software/naos-ui/commit/92783b01bf549736ccf35c6fe2dbc2581350cf86))
* **primitives:** eliminate O(N) scans, redundant renders, and row churn in option lists ([#562](https://github.com/sebastian-software/naos-ui/issues/562)) ([c3f7239](https://github.com/sebastian-software/naos-ui/commit/c3f7239335b101f1752f6b99de231069c0359476))
* **primitives:** move live host properties to class prototypes ([#572](https://github.com/sebastian-software/naos-ui/issues/572)) ([9a81e81](https://github.com/sebastian-software/naos-ui/commit/9a81e81830593dac6269aa6d5eb12ee9fa95bd59))
* **router:** eliminate shadow wildcard scans and parallelize code/data loading ([#561](https://github.com/sebastian-software/naos-ui/issues/561)) ([7d4db99](https://github.com/sebastian-software/naos-ui/commit/7d4db99ea04615243a8fe8028cef598587fc810f))
* **runtime,compiler:** add depth-ordered scheduler, monomorphic Kernel, template walks, and DSD style deduplication ([#570](https://github.com/sebastian-software/naos-ui/issues/570)) ([1ca30a3](https://github.com/sebastian-software/naos-ui/commit/1ca30a3ce96c55268ff64cb22de195de3b2c157b))
* **virtual:** incremental Fenwick setLength and scroll/resize hot paths ([#559](https://github.com/sebastian-software/naos-ui/issues/559)) ([b96b342](https://github.com/sebastian-software/naos-ui/commit/b96b342624ecff0cac99c8cdcba3eb19aebe4714))

## [1.3.0](https://github.com/sebastian-software/naos-ui/compare/naos-ui-v1.2.1...naos-ui-v1.3.0) (2026-12-22)


### Features

* **data,router,vite,primitives:** tighten mutate() types, add nested route(), drop wasted DSD render, emit primitive types & CEM ([#557](https://github.com/sebastian-software/naos-ui/issues/557)) ([b6807b1](https://github.com/sebastian-software/naos-ui/commit/b6807b186e5dda98c749837285650f9be8f2ea10))


### Bug Fixes

* **deps:** update dependency parse5 to v8 [security] ([#550](https://github.com/sebastian-software/naos-ui/issues/550)) ([7d0cb57](https://github.com/sebastian-software/naos-ui/commit/7d0cb57f67671db61c772f9976a7c0371e2ff4cb))
* **deps:** update dependency vite to v8.1.7 [security] ([#548](https://github.com/sebastian-software/naos-ui/issues/548)) ([7def39b](https://github.com/sebastian-software/naos-ui/commit/7def39b5aa858622837205e292c005f004e3a246))


### Performance Improvements

* **compiler:** strip DSD text wrappers, hoist static subtrees, widen template backend ([#556](https://github.com/sebastian-software/naos-ui/issues/556)) ([19881ca](https://github.com/sebastian-software/naos-ui/commit/19881cacfe0a8883d4d257c9489e6bcea87941cb)), closes [#452](https://github.com/sebastian-software/naos-ui/issues/452) [#453](https://github.com/sebastian-software/naos-ui/issues/453)

## [1.2.1](https://github.com/sebastian-software/naos-ui/compare/naos-ui-v1.2.0...naos-ui-v1.2.1) (2026-12-21)


### Bug Fixes

* **release:** build every native package on a live runner, fix musl jobs ([#528](https://github.com/sebastian-software/naos-ui/issues/528)) ([0ac27d7](https://github.com/sebastian-software/naos-ui/commit/0ac27d7bdafc2799b893e1b348c8b4726c1a640e))
* **release:** publish pnpm-packed tarballs from one gated job, require Node 24 ([#526](https://github.com/sebastian-software/naos-ui/issues/526)) ([94d1243](https://github.com/sebastian-software/naos-ui/commit/94d124343391ce9b6f37a337df0caadb718024c4))

## [1.2.0](https://github.com/sebastian-software/naos-ui/compare/naos-ui-v1.1.0...naos-ui-v1.2.0) (2026-12-21)


### Features

* **brand:** apply Kerameikos visual identity and Naos mark across docs, playground, and showcase ([#271](https://github.com/sebastian-software/naos-ui/issues/271)) ([00d72b3](https://github.com/sebastian-software/naos-ui/commit/00d72b3b5cd77216ce173470d586378c8afea62c))
* **data:** add pagedWindowResource() for sparse random-access paging ([#268](https://github.com/sebastian-software/naos-ui/issues/268)) ([8d2644c](https://github.com/sebastian-software/naos-ui/commit/8d2644cc4e6eb5d37c3688ac8cea2f1f4db51303))
* **demos:** add virtualization demos, Playground example, and 3-browser tests ([#259](https://github.com/sebastian-software/naos-ui/issues/259)) ([cd5a15f](https://github.com/sebastian-software/naos-ui/commit/cd5a15f865e55abdea10dd65871eb5ad92185b37))
* extend form controls and keyed row refs for HTML+ ([c86cef3](https://github.com/sebastian-software/naos-ui/commit/c86cef39cc4aecbefd8e3dd08e6d5d5e511fca1f))
* generate live and default form properties ([46ee156](https://github.com/sebastian-software/naos-ui/commit/46ee1564af46ce8952347ee8ddf6e72540d45c2c))
* generate the native form control API and custom validity ([e2a5974](https://github.com/sebastian-software/naos-ui/commit/e2a597427142a2702808bf9144375f7a11049404))
* Playground 2.0 studio & Showcase Hub (Relay, Launchpad, Pulse) ([#269](https://github.com/sebastian-software/naos-ui/issues/269)) ([d4b6ec6](https://github.com/sebastian-software/naos-ui/commit/d4b6ec6ef18684ac937571cc23de80b424ef0f37))
* **primitives:** add data-backed virtual naos-listbox with renderItem (RFC 0012 slice 3.2) ([#262](https://github.com/sebastian-software/naos-ui/issues/262)) ([ae03a49](https://github.com/sebastian-software/naos-ui/commit/ae03a49253289bc3403a44eb37f091a5d5bfdf64))
* **primitives:** build naos-dialog on a native &lt;dialog&gt; without timers ([#254](https://github.com/sebastian-software/naos-ui/issues/254)) ([4b69c5d](https://github.com/sebastian-software/naos-ui/commit/4b69c5d12fdf6f0147e12d34c6c2d36f49727157))
* **primitives:** data-backed virtual naos-select and naos-combobox (RFC 0012 Slice 3.3) ([#263](https://github.com/sebastian-software/naos-ui/issues/263)) ([3c7f80b](https://github.com/sebastian-software/naos-ui/commit/3c7f80b81a6916aaab707ee77ff4db0d767dc566))
* **router:** render request-scoped app snapshots ([0ada76b](https://github.com/sebastian-software/naos-ui/commit/0ada76b145d6a4f30702a074a8ba5c8a51ac683d))
* run form presentation after native validation ([983a5d0](https://github.com/sebastian-software/naos-ui/commit/983a5d0ec3ae0e7a51db33f20afb9fd1428f17c8))
* **showcase:** add interactive DSD hydration and route code-splitting demo ([#270](https://github.com/sebastian-software/naos-ui/issues/270)) ([faa03b1](https://github.com/sebastian-software/naos-ui/commit/faa03b1af47e66d6926853cae0f7ca9fbc4f25a1))
* **virtual,data:** add onRangeChange, paginatedResource(), and paged virtual demo (RFC 0012 slice 3.1) ([#261](https://github.com/sebastian-software/naos-ui/issues/261)) ([02811bb](https://github.com/sebastian-software/naos-ui/commit/02811bb31e3b09519c8fe52c53f76ff8e29e6308))
* **virtual:** add built-in fixed-size list virtualization in &lt;For&gt; (RFC 0011 phase 1) ([#257](https://github.com/sebastian-software/naos-ui/issues/257)) ([5aafeb3](https://github.com/sebastian-software/naos-ui/commit/5aafeb3220a3188174389d9356ddbe4fd81352cf))
* **virtual:** add measured sizes, jump correction, window scrolling, and chat anchoring (RFC 0011 phase 2) ([#258](https://github.com/sebastian-software/naos-ui/issues/258)) ([9368821](https://github.com/sebastian-software/naos-ui/commit/93688217f341f48c2c9643e1b0a4c136ef9d2c13))
* **virtual:** horizontal driver and tree-shakeable scaled scrolling (RFC 0013 Slice 4.1) ([#266](https://github.com/sebastian-software/naos-ui/issues/266)) ([e87be8d](https://github.com/sebastian-software/naos-ui/commit/e87be8d60e87233df4cf44b369905481edf192a8))


### Bug Fixes

* CLI, compiler wrapper, create-naos and package metadata papercuts ([#473](https://github.com/sebastian-software/naos-ui/issues/473)) ([338a3fe](https://github.com/sebastian-software/naos-ui/commit/338a3febe31fc4b830cfa66db83d7301423e5e3b))
* **compiler,runtime:** release rows of duplicate list keys ([#522](https://github.com/sebastian-software/naos-ui/issues/522)) ([993f3c7](https://github.com/sebastian-software/naos-ui/commit/993f3c7d74dc8237d7017a0e90cb7c34c911a358))
* **compiler:** apply event() options, gate flip measurements, namespace xlink/xml attributes ([#509](https://github.com/sebastian-software/naos-ui/issues/509)) ([cb61812](https://github.com/sebastian-software/naos-ui/commit/cb6181201c4fd471e05431a069b172e4d43b2fc7))
* **compiler:** emit plain JavaScript and document bare runtime imports ([#489](https://github.com/sebastian-software/naos-ui/issues/489)) ([1994c46](https://github.com/sebastian-software/naos-ui/commit/1994c466dcd85b2c5e8df83d9c146cdc009e6f78))
* **compiler:** false for true-default boolean props, linear-time source maps ([#496](https://github.com/sebastian-software/naos-ui/issues/496)) ([f75ccf6](https://github.com/sebastian-software/naos-ui/commit/f75ccf6ec97f1772cbb0128eb11882cc60d68819))
* **compiler:** guard inactive Show/Switch branches, support control flow in list rows and SVG ([#495](https://github.com/sebastian-software/naos-ui/issues/495)) ([51f5eea](https://github.com/sebastian-software/naos-ui/commit/51f5eea57d528baff744e6743010059bbe7563bf))
* **compiler:** guard prerendered &lt;form action={...}&gt; until upgrade ([#511](https://github.com/sebastian-software/naos-ui/issues/511)) ([63a9a5b](https://github.com/sebastian-software/naos-ui/commit/63a9a5bab7b0f6c7ba6e69da3770f59ea90730f8))
* **compiler:** keep JSX text literal and follow HTML parsing rules in DSD output ([#468](https://github.com/sebastian-software/naos-ui/issues/468)) ([a7f6cb7](https://github.com/sebastian-software/naos-ui/commit/a7f6cb7413288d5f4eeeb61e1d1987468aea3afd))
* **compiler:** keep module-scope code, write live checked/selected, follow JSX whitespace rules ([#524](https://github.com/sebastian-software/naos-ui/issues/524)) ([1fc674f](https://github.com/sebastian-software/naos-ui/commit/1fc674ff29ff00b8f6bc41a7950866bc2b97a6a3))
* **compiler:** keep Node alive on deep nesting, locate parse and expression errors, link diagnostics to docs ([#502](https://github.com/sebastian-software/naos-ui/issues/502)) ([5425821](https://github.com/sebastian-software/naos-ui/commit/5425821bb830d2449ff86b335fd3ed0801e5eef0))
* **compiler:** linear computed analysis, skip deferred callbacks, track uncalled accessors ([#503](https://github.com/sebastian-software/naos-ui/issues/503)) ([7716e72](https://github.com/sebastian-software/naos-ui/commit/7716e7289c25a3a090990fab6355736b6d266756))
* **compiler:** namespaced attribute identifiers, enumerated attribute keywords, DSD values that match the client ([#505](https://github.com/sebastian-software/naos-ui/issues/505)) ([f388713](https://github.com/sebastian-software/naos-ui/commit/f388713e9c0ce08bfebd3a3dfec120973b7e65a9))
* **compiler:** nullish child text, select value order, child value writes, source maps, output gaps ([#506](https://github.com/sebastian-software/naos-ui/issues/506)) ([3ad68f4](https://github.com/sebastian-software/naos-ui/commit/3ad68f455bde95336f5fa716b2f92fd20f257033))
* **compiler:** read handler and lifecycle callbacks from the OXC AST ([#470](https://github.com/sebastian-software/naos-ui/issues/470)) ([7c03139](https://github.com/sebastian-software/naos-ui/commit/7c0313912134a674dc7382bf6cf1eb02c570030f))
* **compiler:** stop dropping setup statements and lower props, JSX checks, and listener params from the AST ([#493](https://github.com/sebastian-software/naos-ui/issues/493)) ([045f510](https://github.com/sebastian-software/naos-ui/commit/045f510b52a967cbdbc37524cdf50ec447c44ac0))
* **data, data-convex, actions:** int64 keys, subscription leak, retry and lifecycle edge cases ([#484](https://github.com/sebastian-software/naos-ui/issues/484)) ([45ad0e2](https://github.com/sebastian-software/naos-ui/commit/45ad0e233d3a2cd5d3b6c2d4fac121b7c4a13585))
* **data:** bind handle releases to their records and isolate listener errors ([#463](https://github.com/sebastian-software/naos-ui/issues/463)) ([52bbd45](https://github.com/sebastian-software/naos-ui/commit/52bbd452c4133deb30439a59c42ee6bf4834ca57))
* **data:** expire idle restored resources ([065207f](https://github.com/sebastian-software/naos-ui/commit/065207fbedc2acec3b7e5183c26b76cf8e6d946c))
* **data:** keep mutation results, live data and distinct keys; fix paged window counts and errors ([#475](https://github.com/sebastian-software/naos-ui/issues/475)) ([bd3bede](https://github.com/sebastian-software/naos-ui/commit/bd3bede19f0ead9098f88f3ce97ee0251804f476))
* let unmatched links and forms reach the server, keep the active virtual option mounted ([#525](https://github.com/sebastian-software/naos-ui/issues/525)) ([617323f](https://github.com/sebastian-software/naos-ui/commit/617323fc0206ebfb0a38c5ad8544eeca7f9165ed))
* **motion:** batch FLIP reads, ignore scroll in autoLayout, guard springs and infinite waits ([#474](https://github.com/sebastian-software/naos-ui/issues/474)) ([162e0aa](https://github.com/sebastian-software/naos-ui/commit/162e0aa223d479251f01e38402814483d2fe9a15))
* naos CLI bin and output dirs, create-naos starter deps and tsconfig ([#465](https://github.com/sebastian-software/naos-ui/issues/465)) ([05fa519](https://github.com/sebastian-software/naos-ui/commit/05fa519bc742f08a968fdf647e60c107d5b92339))
* **playground:** run user code in a sandboxed preview frame ([#500](https://github.com/sebastian-software/naos-ui/issues/500)) ([4fbbda0](https://github.com/sebastian-software/naos-ui/commit/4fbbda04ac2935741fb0097bbb2cdcd0fe333995))
* **primitives,demos:** lock virtual scroll widths and polish virtual demos ([#267](https://github.com/sebastian-software/naos-ui/issues/267)) ([9dccb9d](https://github.com/sebastian-software/naos-ui/commit/9dccb9d4bbc9d85bb454f182563e0ed1abf81d4b))
* **primitives:** close a11y and behavior audit gaps, load virtual on demand ([#499](https://github.com/sebastian-software/naos-ui/issues/499)) ([3ad09bd](https://github.com/sebastian-software/naos-ui/commit/3ad09bd38a426a512d0afb221148eea8c250202b))
* **primitives:** follow the page language and let apps replace built-in text ([#517](https://github.com/sebastian-software/naos-ui/issues/517)) ([c7af431](https://github.com/sebastian-software/naos-ui/commit/c7af43129502e9767a563fc092e27a3c0a236998))
* **primitives:** keep a shadow-root popover open when focus moves into its content ([#516](https://github.com/sebastian-software/naos-ui/issues/516)) ([6cb0729](https://github.com/sebastian-software/naos-ui/commit/6cb07299621e6a36c691b08dfaa7ca950d13e331)), closes [#514](https://github.com/sebastian-software/naos-ui/issues/514)
* **primitives:** keep switch and toggle values in sync with forms ([#208](https://github.com/sebastian-software/naos-ui/issues/208)) ([0492e13](https://github.com/sebastian-software/naos-ui/commit/0492e13c63c02c3c58d4115f04230bfed1d68271))
* **primitives:** live .value and .open on the remaining primitives ([#301](https://github.com/sebastian-software/naos-ui/issues/301)) ([#512](https://github.com/sebastian-software/naos-ui/issues/512)) ([f07de1f](https://github.com/sebastian-software/naos-ui/commit/f07de1fe2178291fb591692ebd0b51a574b85210))
* **primitives:** number range, combobox filtering, hoverable tooltip, pointer-open keys, date picker width ([#491](https://github.com/sebastian-software/naos-ui/issues/491)) ([07462d9](https://github.com/sebastian-software/naos-ui/commit/07462d92062c12cd17a81ee4ec4ce666724a412c))
* **primitives:** outside-press focus, accordion ids, shadow scroll lock, live value/open, required, tab linking ([#476](https://github.com/sebastian-software/naos-ui/issues/476)) ([90f4026](https://github.com/sebastian-software/naos-ui/commit/90f40263f48a882d4d857cf49a4a9950c093ccee))
* **primitives:** toast placement, dropdown in shadow roots, tabs reconnect, switch RTL ([#471](https://github.com/sebastian-software/naos-ui/issues/471)) ([5cbf0a8](https://github.com/sebastian-software/naos-ui/commit/5cbf0a836c1a1d2aa185bc754651e4a498edeb66))
* rich child props as properties, batched custom element writes, per-element JSX types ([#523](https://github.com/sebastian-software/naos-ui/issues/523)) ([aea5bf5](https://github.com/sebastian-software/naos-ui/commit/aea5bf55451762b8600311094c450ca50ce3765a))
* **router, data:** match server renders like the client and keep snapshots request-safe ([#487](https://github.com/sebastian-software/naos-ui/issues/487)) ([89710d2](https://github.com/sebastian-software/naos-ui/commit/89710d279c07287a1d3dd13c2377a385d131cdad))
* **router:** don't save scroll between a commit and its scroll restore ([#507](https://github.com/sebastian-software/naos-ui/issues/507)) ([9167f58](https://github.com/sebastian-software/naos-ui/commit/9167f585633d36d3f31c5fef7ccad4bd6e84b601))
* **router:** guard nested layouts, keep hash navigation, route inside shadow roots ([#464](https://github.com/sebastian-software/naos-ui/issues/464)) ([e557574](https://github.com/sebastian-software/naos-ui/commit/e557574df7ec64c35db6f2ef11ff0ef51b434e6c))
* **router:** guard submissions and prefetch, keep history and view transitions honest ([#480](https://github.com/sebastian-software/naos-ui/issues/480)) ([d8cb741](https://github.com/sebastian-software/naos-ui/commit/d8cb741f3422722630df5974feea66a156aba8ac))
* **router:** keep navigation inside the app's origin and base path, harden URL handling ([#488](https://github.com/sebastian-software/naos-ui/issues/488)) ([7db220b](https://github.com/sebastian-software/naos-ui/commit/7db220b3fdd2a5868b7f824f8db77ad06ecf6f1d))
* **router:** scroll across reloads, fresh data on reload, lazy error views, shadow-root focus, transition edge cases ([#497](https://github.com/sebastian-software/naos-ui/issues/497)) ([9e705f1](https://github.com/sebastian-software/naos-ui/commit/9e705f1b049382bf788e7b3161f487f7d67108c4))
* **runtime:** filter spread keys, lazy host id, literal-only templates ([#482](https://github.com/sebastian-software/naos-ui/issues/482)) ([156475c](https://github.com/sebastian-software/naos-ui/commit/156475c4a4b0c36d93157be47ee0db6d137a6735))
* **runtime:** harden prop upgrade, effect isolation and lifecycle teardown ([#466](https://github.com/sebastian-software/naos-ui/issues/466)) ([8f058d3](https://github.com/sebastian-software/naos-ui/commit/8f058d3f67474b279b2d56b7657389e5c0fc64bc))
* **showcase:** keep base path, deep links and header links working on Pages ([#472](https://github.com/sebastian-software/naos-ui/issues/472)) ([42f733d](https://github.com/sebastian-software/naos-ui/commit/42f733dc8d0945b51d246a8db09af43e9e2d5dca))
* **sites:** core-api page descriptions, extensionless hydration URL, editor stack overflow ([#520](https://github.com/sebastian-software/naos-ui/issues/520)) ([7427736](https://github.com/sebastian-software/naos-ui/commit/7427736724b3a4fad4cce18b2a916f9bcac75ba1))
* **sites:** docs landmarks and meta, Naos icons, social card, sitemap, and .well-known deploy ([#494](https://github.com/sebastian-software/naos-ui/issues/494)) ([2d3620d](https://github.com/sebastian-software/naos-ui/commit/2d3620d6a3258b7e6e4e9f56ac2aa25958b3da1a))
* **sites:** playground and showcase a11y follow-ups and phone layout ([#504](https://github.com/sebastian-software/naos-ui/issues/504)) ([e52b413](https://github.com/sebastian-software/naos-ui/commit/e52b413d35cfbc9cc14b012c21ccff395362eb33))
* **sites:** Relay write races, dark-mode contrast, WASM trap recovery, bench FAILED rows, playground share links ([#478](https://github.com/sebastian-software/naos-ui/issues/478)) ([d047fbc](https://github.com/sebastian-software/naos-ui/commit/d047fbc888aa102722ab3df287a577891f98a18d))
* **virtual:** document-scrolled lists and measured-list scroll correction ([#469](https://github.com/sebastian-software/naos-ui/issues/469)) ([f1c64b7](https://github.com/sebastian-software/naos-ui/commit/f1c64b735d47cfc30397efe37020c8315ed49b6f))
* **virtual:** finish [#341](https://github.com/sebastian-software/naos-ui/issues/341) (unsized overflow ancestors, scaled lists with page content around them) ([#519](https://github.com/sebastian-software/naos-ui/issues/519)) ([5998427](https://github.com/sebastian-software/naos-ui/commit/59984274f323874d82140fb124df91a85e4bd30e))
* **virtual:** RTL and measured columns, content above lists, scaled scrolling steps and appends ([#481](https://github.com/sebastian-software/naos-ui/issues/481)) ([ec515f7](https://github.com/sebastian-software/naos-ui/commit/ec515f73f9a9f7984572fb9d314e35fef105ec06))
* **virtual:** run the browser suite in CI, cache persisted keys, drop unused driver axis ([#492](https://github.com/sebastian-software/naos-ui/issues/492)) ([03262d0](https://github.com/sebastian-software/naos-ui/commit/03262d068e0f7429fef4f63b77ddd0979bc01bce))
* **vite, actions:** alias-aware prerender CSS, skip ?raw/?url components, dialog submits in enhance() ([#467](https://github.com/sebastian-software/naos-ui/issues/467)) ([fd18bf2](https://github.com/sebastian-software/naos-ui/commit/fd18bf2a1fdf35836bab481d924a6cfc3a9d7fa0))
* **vite, unplugin:** production mode outside Vite, dependency reloads, inline CSS resolution, element declarations ([#477](https://github.com/sebastian-software/naos-ui/issues/477)) ([1fa7824](https://github.com/sebastian-software/naos-ui/commit/1fa7824da1fa4770a27829f22a021475c881e40d))


### Performance Improvements

* **compiler:** mark and hydrate only the nodes read after mount ([#510](https://github.com/sebastian-software/naos-ui/issues/510)) ([55eb5ce](https://github.com/sebastian-software/naos-ui/commit/55eb5cef644dccdab4456df8c6b31819072755d8))

## [1.1.0](https://github.com/sebastian-software/naos-ui/compare/naos-ui-v1.0.0...naos-ui-v1.1.0) (2026-07-21)


### Features

* **actions:** component-local action primitives with native form enhancement ([#154](https://github.com/sebastian-software/naos-ui/issues/154)) ([004b950](https://github.com/sebastian-software/naos-ui/commit/004b950602d098182c5405714e7e21d09ee2e8a6)), closes [#72](https://github.com/sebastian-software/naos-ui/issues/72)
* **compiler:** @naos-ui/compiler-wasm opt-in WebAssembly fallback tier ([#167](https://github.com/sebastian-software/naos-ui/issues/167)) ([00d507a](https://github.com/sebastian-software/naos-ui/commit/00d507ae9a7aeb91f81df2b1c478e748fad92b7a))
* **compiler:** add template DOM backend ([19a20ab](https://github.com/sebastian-software/naos-ui/commit/19a20ab22daf207c0a087566cf6c35ca406a3116))
* **compiler:** clx class helper and style-object CSS custom properties ([#159](https://github.com/sebastian-software/naos-ui/issues/159)) ([f962c6e](https://github.com/sebastian-software/naos-ui/commit/f962c6e94191fd8daa2c3ba7b289a5f2cee7da03))
* **compiler:** derive prop kinds from TypeScript types; add rich property-only props ([#151](https://github.com/sebastian-software/naos-ui/issues/151)) ([67c1756](https://github.com/sebastian-software/naos-ui/commit/67c17560defadb9cb206bdee0c52628c3ed99116)), closes [#104](https://github.com/sebastian-software/naos-ui/issues/104)
* **compiler:** dev-only reactive tracing with inspect() ([#161](https://github.com/sebastian-software/naos-ui/issues/161)) ([3b15483](https://github.com/sebastian-software/naos-ui/commit/3b15483b8dce0740ad4c06ed62445e7826ab3508))
* **compiler:** emit typed element declarations for compiled components ([#152](https://github.com/sebastian-software/naos-ui/issues/152)) ([956a758](https://github.com/sebastian-software/naos-ui/commit/956a7585abdcf62d6da7ffc04c80d1ada23246be)), closes [#107](https://github.com/sebastian-software/naos-ui/issues/107)
* **compiler:** share component CSS via one constructable stylesheet ([#149](https://github.com/sebastian-software/naos-ui/issues/149)) ([83b4258](https://github.com/sebastian-software/naos-ui/commit/83b42582a2bc4f815deb6d2f632eab20a0b1e073)), closes [#105](https://github.com/sebastian-software/naos-ui/issues/105)
* **compiler:** source spans, line/column, and code frames for diagnostics ([#145](https://github.com/sebastian-software/naos-ui/issues/145)) ([faeb0fd](https://github.com/sebastian-software/naos-ui/commit/faeb0fd3d0c676f326866291acb50069d7b0fecd)), closes [#97](https://github.com/sebastian-software/naos-ui/issues/97)
* **create-naos:** npm create starter for zero-to-component setup ([#156](https://github.com/sebastian-software/naos-ui/issues/156)) ([5010509](https://github.com/sebastian-software/naos-ui/commit/5010509e4ce7c7d9190d02fcb00a50e13b6a1794)), closes [#120](https://github.com/sebastian-software/naos-ui/issues/120)
* **data:** lifecycle binding, lazy start, fetching flag, retry, optimistic Convex ([#148](https://github.com/sebastian-software/naos-ui/issues/148)) ([aa85795](https://github.com/sebastian-software/naos-ui/commit/aa85795381848a0ef0666be473333ea4f71ccedd)), closes [#110](https://github.com/sebastian-software/naos-ui/issues/110)
* **docs:** browser compiler playground powered by a WASM naos-core build ([#166](https://github.com/sebastian-software/naos-ui/issues/166)) ([440cbaf](https://github.com/sebastian-software/naos-ui/commit/440cbafc919009cd19db50468ba47732ae396098))
* **docs:** playground redesign with CodeMirror editor and shiki output ([#168](https://github.com/sebastian-software/naos-ui/issues/168)) ([d351118](https://github.com/sebastian-software/naos-ui/commit/d35111851d951ce2b3f6df3c8175035aad8f61ab))
* **docs:** redesign homepage with hero, pipeline, and feature sections ([071db7b](https://github.com/sebastian-software/naos-ui/commit/071db7b821de1db89abfe09d5483984506486545))
* **examples:** tasks app exercising router, data, and motion together ([#147](https://github.com/sebastian-software/naos-ui/issues/147)) ([50d609c](https://github.com/sebastian-software/naos-ui/commit/50d609c4e4d6ba8c679aadcb0b3406817ddf3e86)), closes [#113](https://github.com/sebastian-software/naos-ui/issues/113)
* **motion:** autoLayout helper for automatic direct-child layout motion ([#160](https://github.com/sebastian-software/naos-ui/issues/160)) ([3be3507](https://github.com/sebastian-software/naos-ui/commit/3be3507d013686996ab119f55ede65868876cce5))
* **playground:** standalone site with a curated example gallery ([#169](https://github.com/sebastian-software/naos-ui/issues/169)) ([8fc7e59](https://github.com/sebastian-software/naos-ui/commit/8fc7e594c80cb2dcc67156f1936d8f07fd3653d9))
* **router:** nested layout routes with explicit child outlets and route metadata ([#153](https://github.com/sebastian-software/naos-ui/issues/153)) ([741c289](https://github.com/sebastian-software/naos-ui/commit/741c28926732553bcd89fad997cfc3c7749be008)), closes [#71](https://github.com/sebastian-software/naos-ui/issues/71) [#112](https://github.com/sebastian-software/naos-ui/issues/112)
* **router:** prefetch data reuse, link prefetch UX, transition state, error URLs ([#150](https://github.com/sebastian-software/naos-ui/issues/150)) ([2109c96](https://github.com/sebastian-software/naos-ui/commit/2109c968de967202d82fad6111233cde2e353272))
* **router:** thread typed path params through loaders, actions, and matches ([#143](https://github.com/sebastian-software/naos-ui/issues/143)) ([c8d4245](https://github.com/sebastian-software/naos-ui/commit/c8d424518c3d6bbd8a5f122800281976f2d78512)), closes [#111](https://github.com/sebastian-software/naos-ui/issues/111)
* **runtime:** add shared runtime kernel ([4188a3c](https://github.com/sebastian-software/naos-ui/commit/4188a3cef06b4ebea6f896e626024e3512320178))
* **testing:** ship @naos-ui/testing mount/flush/inspect harness ([#146](https://github.com/sebastian-software/naos-ui/issues/146)) ([3d60c00](https://github.com/sebastian-software/naos-ui/commit/3d60c00a24d0c8827ea784542fc54f0513392b39)), closes [#108](https://github.com/sebastian-software/naos-ui/issues/108)
* **unplugin:** bundler-agnostic component transform for Rollup, esbuild, webpack, and Rspack ([#157](https://github.com/sebastian-software/naos-ui/issues/157)) ([562eb6f](https://github.com/sebastian-software/naos-ui/commit/562eb6fe26e938fe78c88218e9677feb4ed33e05)), closes [#119](https://github.com/sebastian-software/naos-ui/issues/119)
* **vite:** full-reload hot update for compiled components ([#141](https://github.com/sebastian-software/naos-ui/issues/141)) ([2d907d5](https://github.com/sebastian-software/naos-ui/commit/2d907d554a662e6bc0fbd73081c5b1b6a46d8587))


### Bug Fixes

* **ci:** update runtime kernel expectations ([2d870a8](https://github.com/sebastian-software/naos-ui/commit/2d870a8b3d72cec962ca170a4dc25395ab26a209))
* **compiler:** address template backend review feedback ([c2d3a07](https://github.com/sebastian-software/naos-ui/commit/c2d3a078038958a6e6fe48f41713f4c06fdeea17))
* **compiler:** emit authored source mappings ([0905b80](https://github.com/sebastian-software/naos-ui/commit/0905b80c20301697d76eb0e7c99dda66db096118))
* **compiler:** hide inactive control-flow branches ([8c78d1f](https://github.com/sebastian-software/naos-ui/commit/8c78d1fd24bf12e73cbd9c7acf7a0d48680a02ee))
* **data:** evict idle resource cache entries ([#138](https://github.com/sebastian-software/naos-ui/issues/138)) ([b6d2046](https://github.com/sebastian-software/naos-ui/commit/b6d2046c42ba2aa541c0d718b0394c63713354b6)), closes [#109](https://github.com/sebastian-software/naos-ui/issues/109)
* **docs:** guard clipboard access in homepage install command ([37838ed](https://github.com/sebastian-software/naos-ui/commit/37838edcf3d421cc44adbe262965d3d0d2e5c0d3))
* **playground:** resolve internal runtime import ([ad8e337](https://github.com/sebastian-software/naos-ui/commit/ad8e3372a1c8555f6e0687595ccd577e09b43a98))
* **release:** publish packages from one product release ([c974986](https://github.com/sebastian-software/naos-ui/commit/c974986dfbe175ee27753dc7ea1ec6aa9dfe7f1a))
* **runtime:** address shared kernel review ([3c4424b](https://github.com/sebastian-software/naos-ui/commit/3c4424b9365342499b2978fba2918c1e7244957f))
* **runtime:** harden disconnect scheduling ([24835fa](https://github.com/sebastian-software/naos-ui/commit/24835fac21b596d3da63256f21d5be64922561cd))
* **runtime:** normalize compound spread events ([a75429e](https://github.com/sebastian-software/naos-ui/commit/a75429e97c39f5705f690a829e50476886cd6c1d))
* **runtime:** recover from update errors ([bf2ec76](https://github.com/sebastian-software/naos-ui/commit/bf2ec7645c4cc8e7f4358ba23bd5137b422faf49))
* **runtime:** restart effects after reconnect ([439fa04](https://github.com/sebastian-software/naos-ui/commit/439fa04515e640d9d448f88f13f5e899bcb25332))
* **runtime:** satisfy lint warnings ([ca581fb](https://github.com/sebastian-software/naos-ui/commit/ca581fb61eeb56c230b664c33c5ae0dfd40794c7))
* **signals:** skip equal state writes ([c7fc46b](https://github.com/sebastian-software/naos-ui/commit/c7fc46b448198d60be484fa54fa629bd43d72bb7))
* **tooling:** align fresh project with stable tags ([b782633](https://github.com/sebastian-software/naos-ui/commit/b78263360b5ccf6bd64ba6d86939e9ce15e2b7e4))
* **vite:** dev-mode correctness for inline styles and hasChanged ([#142](https://github.com/sebastian-software/naos-ui/issues/142)) ([2c9a85b](https://github.com/sebastian-software/naos-ui/commit/2c9a85be679eae0fb6141090f3f1ac2f74d20358)), closes [#101](https://github.com/sebastian-software/naos-ui/issues/101)

## 1.0.0 (2026-07-12)

Initial coordinated `1.0.0` release across the `@naos-ui` package set. Before
`1.1.0`, release notes were generated per package; the key `1.0.0` highlights
and migration notes are consolidated here.

### Migration Notes: Removal of Legacy Authoring APIs (`9f09c81`)

Commit [`9f09c81`](https://github.com/sebastian-software/naos-ui/commit/9f09c8130c03fdd685cc1a3b3e3b0fa7b0f59bd3)
removed the early pre-1.0 authoring APIs from `@naos-ui/core` and the compiler
(source files still using them fail with `NAOS_REMOVED_AUTHORING_API`):

* `component(tagName, options?, render)` -> export a PascalCase function
  component (for example `export function Counter() { ... }`), with optional
  `export const options = { ... } satisfies ComponentOptions`.
* `prop()` / `prop.string()` / `prop.boolean()` / `prop.number()` -> declare
  typed function parameters with defaults (for example
  `export function Counter({ label = "Count" }: CounterProps = {})`).
* `signal(initialValue)` -> `state(initialValue)`.
* `useHost()` -> `host()`.
* Removed types `ComponentRender`, `ComponentDefinition`, `PropOptions`,
  `PropAccessor`, `SignalAccessor`, and `PropFactory`.

### Features

* **compiler:** add compiler diagnostics, CLI (`naos compile`, `naos prerender`, `naos info`), and native compiler distribution (`@naos-ui/compiler-*`) ([f95b818](https://github.com/sebastian-software/naos-ui/commit/f95b818c27cb1ade1d7db00a7f2892c17deeb129), [e4fdf8a](https://github.com/sebastian-software/naos-ui/commit/e4fdf8a8df77344900f4171b97c9c86c1be17556))
* **compiler:** generate package-stable custom element tags ([#127](https://github.com/sebastian-software/naos-ui/issues/127)) ([46f79ac](https://github.com/sebastian-software/naos-ui/commit/46f79aca3b8d88718758e22d5a776d8c5599fe6e))
* **compiler:** add `<Switch>`/`<Match>`, `<For>`/`<Index>`, keyed `.map()`, keyed `<For motion="flip">`, direct element refs, reactive update batching, and inline CSS prerender contract ([05cfbdb](https://github.com/sebastian-software/naos-ui/commit/05cfbdbf9fffb04f35b2676a10a96254eeb705f7), [55dc22f](https://github.com/sebastian-software/naos-ui/commit/55dc22f3dd8e84bd4fbe0e4c733cc27fe76374ca), [70635ab](https://github.com/sebastian-software/naos-ui/commit/70635ab41f1b84d1e398d2441eeb7bdb282021b4), [81e3fb2](https://github.com/sebastian-software/naos-ui/commit/81e3fb2bdbbf2ac2d75b055ea5c322e35f3d516f), [48decb5](https://github.com/sebastian-software/naos-ui/commit/48decb5f7b3d12f22c23e7fd09e1675ff98669e2), [cf1b549](https://github.com/sebastian-software/naos-ui/commit/cf1b549ccf9ff6981b20afd21bd83fda8b9b85a4), [a0e31b4](https://github.com/sebastian-software/naos-ui/commit/a0e31b483a9ce63915fc62b413993e015d6682fe))
* **core:** add abortable async lifecycle handles and derive listener names from JSX attributes ([#126](https://github.com/sebastian-software/naos-ui/issues/126)) ([f493f5f](https://github.com/sebastian-software/naos-ui/commit/f493f5fb3d7272f72c13c32f5b78f48e787e7a98), [477f8f6](https://github.com/sebastian-software/naos-ui/commit/477f8f658452041b94fe45c53e083bffa578ac1a))
* **core:** remove legacy authoring APIs ([9f09c81](https://github.com/sebastian-software/naos-ui/commit/9f09c8130c03fdd685cc1a3b3e3b0fa7b0f59bd3))
* **data:** add `@naos-ui/data` and `@naos-ui/data-convex` resource packages ([543bcde](https://github.com/sebastian-software/naos-ui/commit/543bcde108357adb94336dfd2bfb617caad9a402))
* **motion:** add `@naos-ui/motion` kernel package and spring token CSS classes ([e096a7e](https://github.com/sebastian-software/naos-ui/commit/e096a7e7a031a60e90a245a5d195420b2d3c9cf1), [0b8e687](https://github.com/sebastian-software/naos-ui/commit/0b8e6874aa0fd3d57b2b430143e5443727cb1d7e))
* **primitives:** add initial accessible `@naos-ui/primitives` element suite, native context helper, overlay contract, and presence transition lifecycle ([#58](https://github.com/sebastian-software/naos-ui/issues/58)) ([743f02c](https://github.com/sebastian-software/naos-ui/commit/743f02cb3dc4e30d4cc2a83d266e37b0f69fe1af), [fe163ac](https://github.com/sebastian-software/naos-ui/commit/fe163acd8054de8f35dca2335a254e5aa35867f2), [470273d](https://github.com/sebastian-software/naos-ui/commit/470273ddee956b22af6de38e57a689ebcd98dc68), [6343c97](https://github.com/sebastian-software/naos-ui/commit/6343c971a625959e758df92074d551195e2071bc))
* **router:** add `@naos-ui/router` with loaders, actions, and scroll/focus restoration ([56f0576](https://github.com/sebastian-software/naos-ui/commit/56f0576ea1dd3c5c91326ca7cd91939c5da2ee84), [bca4308](https://github.com/sebastian-software/naos-ui/commit/bca4308141c05bfb786f17494583edf053635d69), [2d04ebc](https://github.com/sebastian-software/naos-ui/commit/2d04ebc85078bfd7f7e9395caae2430e28245bf9))

### Bug Fixes

* **cli:** clarify info json help ([366c372](https://github.com/sebastian-software/naos-ui/commit/366c372e01d01eea60921b6d7f7ff08df6c19c02))
* **core:** narrow public component options ([97ed6dd](https://github.com/sebastian-software/naos-ui/commit/97ed6ddd74cf4012020d6d46afc84218f774e7b))
* **primitives:** ship overlay behavior helper ([115f2af](https://github.com/sebastian-software/naos-ui/commit/115f2afe29812d129dfec5762e76e02b7d42ff02))
* **router:** address review blockers ([2acc112](https://github.com/sebastian-software/naos-ui/commit/2acc1125e75ebf34af5ac8ecba521b106524f3ed))
