# Changelog

## [4.3.0](https://github.com/supabase/sdk/compare/capability-matrix/v4.2.0...capability-matrix/v4.3.0) (2026-12-31)


### Features

* **storage:** retry HTTP 423 in resumable uploads ([#511](https://github.com/supabase/sdk/issues/511)) ([e493bc8](https://github.com/supabase/sdk/commit/e493bc8c798954efe41023a66d3a06db845755de))


### Bug Fixes

* **realtime:** stop reconnecting after an upgrade refused with 401, 403 or 404 ([#425](https://github.com/supabase/sdk/issues/425)) ([d07d7d1](https://github.com/supabase/sdk/commit/d07d7d14dac58cdbc8dc88de7d299f33db642eb9))

## [4.2.0](https://github.com/supabase/sdk/compare/capability-matrix/v4.1.0...capability-matrix/v4.2.0) (2026-12-30)


### Features

* **auth:** add auth.oauth_server.get_user_info for the OAuth UserInfo endpoint ([#459](https://github.com/supabase/sdk/issues/459)) ([91f8824](https://github.com/supabase/sdk/commit/91f88240a5c3973ca4d354f3f5dc70aef019f483))
* **auth:** add update_user and identities specs ([#312](https://github.com/supabase/sdk/issues/312)) ([648d494](https://github.com/supabase/sdk/commit/648d494a30c8ed95e6c50b4bd9df69a6b67dad5e))


### Bug Fixes

* bump oxfmt to 0.84.0 and widen its optional peer range to 0.85 ([#509](https://github.com/supabase/sdk/issues/509)) ([0bf5fc3](https://github.com/supabase/sdk/commit/0bf5fc334b1c29d6f0973c96d272083cf8ad958a))
* **client:** encode typed special date values like any other value for Edge Functions ([#506](https://github.com/supabase/sdk/issues/506)) ([0498ae3](https://github.com/supabase/sdk/commit/0498ae3b7a9daf4b26746cdf5236e62d2f7a9cf2))

## [4.1.0](https://github.com/supabase/sdk/compare/capability-matrix/v4.0.0...capability-matrix/v4.1.0) (2026-12-29)


### Features

* **auth:** add MFA challenge, verify, unenroll, list-factors, and AAL specs ([#313](https://github.com/supabase/sdk/issues/313)) ([eb88bf6](https://github.com/supabase/sdk/commit/eb88bf6ec5a377434ada4285ed9c9783251564f2))
* **capability-matrix:** add a Pull requests page that shows the PRs needing attention ([#491](https://github.com/supabase/sdk/issues/491)) ([fd01ee3](https://github.com/supabase/sdk/commit/fd01ee3d5f859eb02b20d8d6511e2180e52752cc))
* **capability-matrix:** add Quint models of auth and realtime specs ([#477](https://github.com/supabase/sdk/issues/477)) ([d3fa02c](https://github.com/supabase/sdk/commit/d3fa02c5a9cfcaf99287d95bfd86c2a99ee3271e))
* **client:** add date_time_encoding with the date and time encoding spec ([#452](https://github.com/supabase/sdk/issues/452)) ([5daa642](https://github.com/supabase/sdk/commit/5daa6420ede54274a76130a9521c57658f18dc8d))
* **database:** add the request_timeout spec ([#191](https://github.com/supabase/sdk/issues/191)) ([c1eed56](https://github.com/supabase/sdk/commit/c1eed56b7a180105b03681f0697560909f304931))
* **storage:** spec the analytics Iceberg catalog capabilities ([#387](https://github.com/supabase/sdk/issues/387)) ([9a5a523](https://github.com/supabase/sdk/commit/9a5a523b47397ff33dcff377f9a597c7f10d0891))


### Bug Fixes

* **client:** send untyped date and time values with their own offset ([#504](https://github.com/supabase/sdk/issues/504)) ([981d9dc](https://github.com/supabase/sdk/commit/981d9dc0ee077d7a0210b0499805892668a1cc7a))

## [4.0.0](https://github.com/supabase/sdk/compare/capability-matrix/v3.1.0...capability-matrix/v4.0.0) (2026-12-23)


### ⚠ BREAKING CHANGES

* **auth:** keep the session when the refresh before sign-out answers 429 ([#481](https://github.com/supabase/sdk/issues/481))

### Features

* **auth:** discard a refresh answer when the held session changed while it ran ([#478](https://github.com/supabase/sdk/issues/478)) ([ce2e64d](https://github.com/supabase/sdk/commit/ce2e64d45af9e83c1fab861b9fc8dea30d324cd6))
* **database:** quote filter columns that PostgREST reads as request options ([#475](https://github.com/supabase/sdk/issues/475)) ([c82bf2b](https://github.com/supabase/sdk/commit/c82bf2bbc6451d86b99ce15490cc3724bb6c5ca3))


### Bug Fixes

* **auth:** keep the session when the refresh before sign-out answers 429 ([#481](https://github.com/supabase/sdk/issues/481)) ([b2e533a](https://github.com/supabase/sdk/commit/b2e533a08bd272964e76e616d8366500119205c1))
* **realtime:** reset the reconnect attempt count on the first heartbeat reply, not on open ([#486](https://github.com/supabase/sdk/issues/486)) ([b9086bb](https://github.com/supabase/sdk/commit/b9086bb967e3b4dd35695edd49c1eb996065975d))

## [3.1.0](https://github.com/supabase/sdk/compare/capability-matrix/v3.0.0...capability-matrix/v3.1.0) (2026-12-21)


### Features

* **capability-matrix:** add support for Gherkin tests to spec files ([#422](https://github.com/supabase/sdk/issues/422)) ([56cea98](https://github.com/supabase/sdk/commit/56cea98fdf84676a32204e20ae7547c645bb0c29))
* **storage:** add multipart upload abort action to bucket lifecycle ([#471](https://github.com/supabase/sdk/issues/471)) ([90750f7](https://github.com/supabase/sdk/commit/90750f70f266b3d02ae2cafbb119cf04e3abad82))

## [3.0.0](https://github.com/supabase/sdk/compare/capability-matrix/v2.6.0...capability-matrix/v3.0.0) (2026-12-14)


### ⚠ BREAKING CHANGES

* **storage:** remove iceberg capabilities storage does not serve ([#388](https://github.com/supabase/sdk/issues/388))

### Features

* **capability-matrix:** add database.observability.client_spans ([#380](https://github.com/supabase/sdk/issues/380)) ([3b6d838](https://github.com/supabase/sdk/commit/3b6d838dd64a00559895b33e8b01c764dc2830e1))
* **storage:** remove iceberg capabilities storage does not serve ([#388](https://github.com/supabase/sdk/issues/388)) ([5cb1342](https://github.com/supabase/sdk/commit/5cb13425969303265564e77933f306665f634921))


### Bug Fixes

* **capability-matrix:** drop unknown feature ids instead of the whole SDK ([#448](https://github.com/supabase/sdk/issues/448)) ([d17a723](https://github.com/supabase/sdk/commit/d17a7230bcd50628c8e9e2db26a155c412e6c2b9))

## [2.6.0](https://github.com/supabase/sdk/compare/capability-matrix/v2.5.0...capability-matrix/v2.6.0) (2026-12-02)


### Features

* **capability-matrix:** add trace origination and the trace propagation specs ([#408](https://github.com/supabase/sdk/issues/408)) ([505d4cc](https://github.com/supabase/sdk/commit/505d4cc46333d3b95ebe4aa1bab6b723ff77ea62))
* **database:** let generated write types set a column to the server's current time ([#411](https://github.com/supabase/sdk/issues/411)) ([d146d37](https://github.com/supabase/sdk/commit/d146d37bfd40bce1786f084f8c59c23587663bd1))

## [2.5.0](https://github.com/supabase/sdk/compare/capability-matrix/v2.4.0...capability-matrix/v2.5.0) (2026-12-01)


### Features

* **capability-matrix:** add a History page and Supabase project ([#399](https://github.com/supabase/sdk/issues/399)) ([6071e8e](https://github.com/supabase/sdk/commit/6071e8ec99667b52c8ad1311fbb7697cd5d7bcf1))
* **capability-matrix:** count Go as a core SDK ([#407](https://github.com/supabase/sdk/issues/407)) ([56630a3](https://github.com/supabase/sdk/commit/56630a328c7b85d7175175e9b9fad70ccfc62f8a))
* **client:** let libraries append via and middleware to X-Client-Info ([#376](https://github.com/supabase/sdk/issues/376)) ([ecb8f31](https://github.com/supabase/sdk/commit/ecb8f3199f5654fac7fa0698d3cb7e4a00e9ca06))
* **realtime:** add postgres_changes_wait capability ([#106](https://github.com/supabase/sdk/issues/106)) ([cac8325](https://github.com/supabase/sdk/commit/cac832552ba0a457443c125c9cee42cee61dccbb))


### Bug Fixes

* **capability-matrix:** use supabase org for csharp/kotlin and include them in parity ([#372](https://github.com/supabase/sdk/issues/372)) ([0b0c5e6](https://github.com/supabase/sdk/commit/0b0c5e6188dbafdfbdf1011a6c031f6a5e893656))
* **realtime:** pause the heartbeat schedule while a pending heartbeat serves as the probe ([#336](https://github.com/supabase/sdk/issues/336)) ([7012fd8](https://github.com/supabase/sdk/commit/7012fd855d45b57b1c3a941e1925b1b02914cbe5))

## [2.4.0](https://github.com/supabase/sdk/compare/capability-matrix/v2.3.0...capability-matrix/v2.4.0) (2026-11-12)


### Features

* **auth:** Update get_claims to be specific about error handling ([#323](https://github.com/supabase/sdk/issues/323)) ([3cfec20](https://github.com/supabase/sdk/commit/3cfec2022d5bd6a5abc8c23bdce869a934fde184))
* **capability-matrix:** verify Swift @_spi symbols ([#356](https://github.com/supabase/sdk/issues/356)) ([4f67282](https://github.com/supabase/sdk/commit/4f6728274476337c298ab7b00f98c85fe50507e3))
* **client:** add client_info capability with the X-Client-Info header spec ([#340](https://github.com/supabase/sdk/issues/340)) ([2d2e0ed](https://github.com/supabase/sdk/commit/2d2e0ed57ff5a4846af84cd3400fd6f7b8109ba1))

## [2.3.0](https://github.com/supabase/sdk/compare/capability-matrix/v2.2.0...capability-matrix/v2.3.0) (2026-11-09)


### Features

* **capability-matrix:** rewrite the Python symbol extractor in Python ([33d9f4f](https://github.com/supabase/sdk/commit/33d9f4fa8af2c0f04e5da1723d4da6dabd381b79))
* **storage:** add storage.vector_buckets.get_vector_bucket ([#320](https://github.com/supabase/sdk/issues/320)) ([091b0e5](https://github.com/supabase/sdk/commit/091b0e58db8b075090fe5ddf65cef77ea2710a6a))

## [2.2.0](https://github.com/supabase/sdk/compare/capability-matrix/v2.1.0...capability-matrix/v2.2.0) (2026-11-05)


### Features

* **realtime:** add foreground liveness probe and network path wake capabilities ([#325](https://github.com/supabase/sdk/issues/325)) ([6a3d779](https://github.com/supabase/sdk/commit/6a3d7790611395c3d763d5caec2aca0c61f1c3dc))

## [2.1.0](https://github.com/supabase/sdk/compare/capability-matrix/v2.0.0...capability-matrix/v2.1.0) (2026-11-04)


### Features

* **capability-matrix:** speed up the Swift public API check ([#322](https://github.com/supabase/sdk/issues/322)) ([897f366](https://github.com/supabase/sdk/commit/897f36616f80973c3e139af4fc0670f52722f73a))

## [2.0.0](https://github.com/supabase/sdk/compare/capability-matrix/v1.20.0...capability-matrix/v2.0.0) (2026-11-04)


### ⚠ BREAKING CHANGES

* **functions:** rename set_auth_token to auth_token ([#90](https://github.com/supabase/sdk/issues/90))

### Features

* **functions:** rename set_auth_token to auth_token ([#90](https://github.com/supabase/sdk/issues/90)) ([b73f439](https://github.com/supabase/sdk/commit/b73f43995161e83bd2d1043d268f9fdfb992e5a7))

## [1.20.0](https://github.com/supabase/sdk/compare/capability-matrix/v1.19.0...capability-matrix/v1.20.0) (2026-11-03)


### Features

* **auth:** Add spec for `AuthClient.signOut()` ([#302](https://github.com/supabase/sdk/issues/302)) ([cb01912](https://github.com/supabase/sdk/commit/cb01912a86d3aeb365830d20fcde3fe94b301c81))
* **realtime:** add broadcast_persist capability and spec ([#310](https://github.com/supabase/sdk/issues/310)) ([9a4432e](https://github.com/supabase/sdk/commit/9a4432e699ed209135fb3ff0181e1fc07f56b0a9))

## [1.19.0](https://github.com/supabase/sdk/compare/capability-matrix/v1.18.0...capability-matrix/v1.19.0) (2026-10-21)


### Features

* **go-symbol-extractor:** qualify Go symbols by their root-relative package path ([#295](https://github.com/supabase/sdk/issues/295)) ([9ab6e11](https://github.com/supabase/sdk/commit/9ab6e11eb6991d620b8486241c72d250bc89c1ba))

## [1.18.0](https://github.com/supabase/sdk/compare/capability-matrix/v1.17.0...capability-matrix/v1.18.0) (2026-10-20)


### Features

* **storage:** add purge_project_cache capability ([#294](https://github.com/supabase/sdk/issues/294)) ([94b4da6](https://github.com/supabase/sdk/commit/94b4da6f710ac793e0dd8152d0913c9931782dd6))
* **storage:** add transfer_progress capability and spec ([#282](https://github.com/supabase/sdk/issues/282)) ([1d2c1be](https://github.com/supabase/sdk/commit/1d2c1be5afef1b456a6430dd78ea6a879be3266d))

## [1.17.0](https://github.com/supabase/sdk/compare/capability-matrix/v1.16.0...capability-matrix/v1.17.0) (2026-10-19)


### Features

* **storage:** add resumable_upload capability and spec ([#278](https://github.com/supabase/sdk/issues/278)) ([93373b0](https://github.com/supabase/sdk/commit/93373b01181ba9cf10bf6f3ac8b30f1de737af09))

## [1.16.0](https://github.com/supabase/sdk/compare/capability-matrix/v1.15.0...capability-matrix/v1.16.0) (2026-10-16)


### Features

* **database:** add generated types capabilities for typed queries and function calls ([#276](https://github.com/supabase/sdk/issues/276)) ([1fd943a](https://github.com/supabase/sdk/commit/1fd943a60f988064576d4bb93127cd7524afbb7f))

## [1.15.0](https://github.com/supabase/sdk/compare/capability-matrix/v1.14.0...capability-matrix/v1.15.0) (2026-10-12)


### Features

* **auth:** add `admin.update_mfa_factor` with spec ([#255](https://github.com/supabase/sdk/issues/255)) ([4b93121](https://github.com/supabase/sdk/commit/4b931210b1d1a3d6a5ceca208e2dbf76378d7ecd))
* **auth:** add the `sso_admin` group with specs ([#256](https://github.com/supabase/sdk/issues/256)) ([e055c18](https://github.com/supabase/sdk/commit/e055c185bea47d567a42efcabe4388156555faf3))
* **capability-matrix:** add search to the rendered matrix site ([#247](https://github.com/supabase/sdk/issues/247)) ([927e401](https://github.com/supabase/sdk/commit/927e401210bc87c57b2b988b0a4e1dc7fb630637))

## [1.14.0](https://github.com/supabase/sdk/compare/capability-matrix/v1.13.0...capability-matrix/v1.14.0) (2026-09-29)


### Features

* **capability-matrix:** let an implemented entry declare it has no public symbols ([#239](https://github.com/supabase/sdk/issues/239)) ([ed6d632](https://github.com/supabase/sdk/commit/ed6d6327997f42c4572dc4f9ba5ff96f2548339c))

## [1.13.0](https://github.com/supabase/sdk/compare/capability-matrix-v1.12.0...capability-matrix/v1.13.0) (2026-09-24)


### Features

* **capability-matrix:** move the package and its CI onto bun ([#199](https://github.com/supabase/sdk/issues/199)) ([24609fc](https://github.com/supabase/sdk/commit/24609fc83957963951a3c690a1d1fde756fea44d))


### Bug Fixes

* tag releases as package/vX.Y.Z so dependabot can track them ([#209](https://github.com/supabase/sdk/issues/209)) ([04b2dc1](https://github.com/supabase/sdk/commit/04b2dc1e399098e08daa67c76d19cecafe4a68d2))

## [1.12.0](https://github.com/supabase/sdk/compare/capability-matrix-v1.11.0...capability-matrix-v1.12.0) (2026-09-17)


### Features

* **database:** add write operation capabilities ([#194](https://github.com/supabase/sdk/issues/194)) ([f646e31](https://github.com/supabase/sdk/commit/f646e312b3bce9404db965ec4216baee9cedec30))

## [1.11.0](https://github.com/supabase/sdk/compare/capability-matrix-v1.10.0...capability-matrix-v1.11.0) (2026-09-15)


### Features

* **client:** add `observability.diagnostic_logging` with spec ([#183](https://github.com/supabase/sdk/issues/183)) ([c8b6598](https://github.com/supabase/sdk/commit/c8b659821bb98b042ca554e43663117de2c9d7f6))

## [1.10.0](https://github.com/supabase/sdk/compare/capability-matrix-v1.9.0...capability-matrix-v1.10.0) (2026-09-14)


### Features

* add full API coverage mode ([#176](https://github.com/supabase/sdk/issues/176)) ([ef94626](https://github.com/supabase/sdk/commit/ef946260f055559c49a78d94aa529239bd88a534)), closes [#96](https://github.com/supabase/sdk/issues/96)


### Bug Fixes

* **matrix:** allow anonymous compliance aggregation ([#157](https://github.com/supabase/sdk/issues/157)) ([00a3b6d](https://github.com/supabase/sdk/commit/00a3b6d9b895b4d4b923d79b3822fb2e6ea912d2))

## [1.9.0](https://github.com/supabase/sdk/compare/capability-matrix-v1.8.0...capability-matrix-v1.9.0) (2026-09-07)


### Features

* add MFA recovery codes capability ([#151](https://github.com/supabase/sdk/issues/151)) ([6801932](https://github.com/supabase/sdk/commit/6801932c013eba45034934294c0f5007909ee13d))
* **database:** add `configuration.access_token` with spec ([#149](https://github.com/supabase/sdk/issues/149)) ([e8cf4f4](https://github.com/supabase/sdk/commit/e8cf4f4fc8df82e9e4897d01adf823b0366cf99b))

## [1.8.0](https://github.com/supabase/sdk/compare/capability-matrix-v1.7.0...capability-matrix-v1.8.0) (2026-09-03)


### Features

* **database:** add openapi_spec capability ([#148](https://github.com/supabase/sdk/issues/148)) ([90e3cd5](https://github.com/supabase/sdk/commit/90e3cd5f1ab9c0462fd6bbd17e0334b28b723dec))
* **storage:** add bucket lifecycle capabilities ([#147](https://github.com/supabase/sdk/issues/147)) ([c9c42b1](https://github.com/supabase/sdk/commit/c9c42b16413e7065a20ba2a9d8d2ecfaf27ab6f9))


### Bug Fixes

* **capability-matrix:** decode Swift symbol file URLs ([#134](https://github.com/supabase/sdk/issues/134)) ([a8e68a9](https://github.com/supabase/sdk/commit/a8e68a9699818c3d96d63273d18aaee5d01c07c6))

## [1.7.0](https://github.com/supabase/sdk/compare/capability-matrix-v1.6.0...capability-matrix-v1.7.0) (2026-09-01)


### Features

* **storage:** add object versioning capabilities ([#131](https://github.com/supabase/sdk/issues/131)) ([694a9c2](https://github.com/supabase/sdk/commit/694a9c21ab88d292ac048f1bf6756ba2abbaba9b))

## [1.6.0](https://github.com/supabase/sdk/compare/capability-matrix-v1.5.0...capability-matrix-v1.6.0) (2026-08-28)


### Features

* Add spec for single row database modifiers ([#99](https://github.com/supabase/sdk/issues/99)) ([b39cce3](https://github.com/supabase/sdk/commit/b39cce3487840a2e4486dac126e0392a6c778b6b))


### Bug Fixes

* Specs ([#100](https://github.com/supabase/sdk/issues/100)) ([de17547](https://github.com/supabase/sdk/commit/de175476457f759a567803d3b4417df206d8aa52))


### Miscellaneous Chores

* release 1.3.0 ([#97](https://github.com/supabase/sdk/issues/97)) ([ee2ef6e](https://github.com/supabase/sdk/commit/ee2ef6e5d2da7fb9b9676b39666ca2152d463dbc))
