# Changelog

## [0.7.1](https://github.com/supabase/sdk/compare/typegen/v0.7.0...typegen/v0.7.1) (2026-12-17)


### Bug Fixes

* **typegen:** run the cached source build of a Swift pin before downloading its release ([#467](https://github.com/supabase/sdk/issues/467)) ([a18341d](https://github.com/supabase/sdk/commit/a18341d56b5d4edf0894e7c1a6bee6daab89e826))

## [0.7.0](https://github.com/supabase/sdk/compare/typegen/v0.6.3...typegen/v0.7.0) (2026-12-16)


### Features

* **typegen:** run the verified prebuilt supabase-typegen for Swift ([#462](https://github.com/supabase/sdk/issues/462)) ([6e9e957](https://github.com/supabase/sdk/commit/6e9e9572d1aa4cff7d52f82de32c695aa25a5712))


### Bug Fixes

* **typegen:** lower @sigstore/verify to ^4.1.4, locked at 4.1.4 ([#464](https://github.com/supabase/sdk/issues/464)) ([4b07a66](https://github.com/supabase/sdk/commit/4b07a66641c87675974e2fabbe75b5d5405f4779))

## [0.6.3](https://github.com/supabase/sdk/compare/typegen/v0.6.2...typegen/v0.6.3) (2026-12-16)


### Bug Fixes

* **typegen:** bump @supabase/postgrest-typegen to 0.11.0 ([f2729ec](https://github.com/supabase/sdk/commit/f2729ec70cf7514ab69ffd6cd40b4ae87c996f9e))

## [0.6.2](https://github.com/supabase/sdk/compare/typegen/v0.6.1...typegen/v0.6.2) (2026-12-11)


### Bug Fixes

* **typegen:** generate supabase-py 2 types outside a Python project ([#446](https://github.com/supabase/sdk/issues/446)) ([8bf6828](https://github.com/supabase/sdk/commit/8bf68284d0112d9d6b9ed5a54ac968abe6a7df62))

## [0.6.1](https://github.com/supabase/sdk/compare/typegen/v0.6.0...typegen/v0.6.1) (2026-12-10)


### Bug Fixes

* **typegen:** put &lt;RootNamespace&gt; in a code span in the csharp-namespace help ([#443](https://github.com/supabase/sdk/issues/443)) ([12ded53](https://github.com/supabase/sdk/commit/12ded530ad8933fe9cf66323dae4e99d26d8e681))

## [0.6.0](https://github.com/supabase/sdk/compare/typegen/v0.5.0...typegen/v0.6.0) (2026-12-10)


### ⚠ BREAKING CHANGES

* **typegen:** read the supabase-py version from pyproject.toml and fail when it is unknown ([#416](https://github.com/supabase/sdk/issues/416))

### Features

* **typegen:** add a csharp language that runs supabase-typegen ([#428](https://github.com/supabase/sdk/issues/428)) ([1dff5ce](https://github.com/supabase/sdk/commit/1dff5cedd26ba489abc3716d2d4884d69232c8b2))


### Bug Fixes

* **typegen:** bump @supabase/postgrest-typegen to 0.10.0 ([f6b1589](https://github.com/supabase/sdk/commit/f6b1589f2ba0d88242b39cb93911be1090d5e4cd))
* **typegen:** read the supabase-py version from pyproject.toml and fail when it is unknown ([#416](https://github.com/supabase/sdk/issues/416)) ([cba26c9](https://github.com/supabase/sdk/commit/cba26c98118b59b500907734aca8676267fb0638))

## [0.5.0](https://github.com/supabase/sdk/compare/typegen/v0.4.0...typegen/v0.5.0) (2026-12-02)


### Features

* **typegen:** add an experimental json language that outputs the GeneratorMetadata document ([#409](https://github.com/supabase/sdk/issues/409)) ([9833de5](https://github.com/supabase/sdk/commit/9833de55fbf869a3106b646b87f825b837b3b6c5))
* **typegen:** pick the Python generator from the project's supabase-py major version ([#395](https://github.com/supabase/sdk/issues/395)) ([c12ce5b](https://github.com/supabase/sdk/commit/c12ce5b112acb2b71e0f257d5644eefc651f3c77))


### Bug Fixes

* **typegen:** bump @supabase/postgrest-typegen to 0.9.0 ([cf10ae6](https://github.com/supabase/sdk/commit/cf10ae6f6dce26a3473b81111ee22c293678b6ac))

## [0.4.0](https://github.com/supabase/sdk/compare/typegen/v0.3.4...typegen/v0.4.0) (2026-11-13)


### Features

* **typegen:** pick the supabase-typegen source with swift-typegen-source ([#361](https://github.com/supabase/sdk/issues/361)) ([95ae8d0](https://github.com/supabase/sdk/commit/95ae8d04fd50912164f5ddbfd8c023356bd3e4e9))

## [0.3.4](https://github.com/supabase/sdk/compare/typegen/v0.3.3...typegen/v0.3.4) (2026-11-12)


### Bug Fixes

* **typegen:** bump @supabase/postgrest-typegen to 0.8.1 ([9d680fe](https://github.com/supabase/sdk/commit/9d680fe7f748306b2880c1c430186a3dab7bd1b5))

## [0.3.3](https://github.com/supabase/sdk/compare/typegen/v0.3.2...typegen/v0.3.3) (2026-11-11)


### Bug Fixes

* **typegen:** bump @supabase/postgrest-typegen to 0.8.0 ([011fd03](https://github.com/supabase/sdk/commit/011fd03147348720677e623961ee7282a2b96f13))

## [0.3.2](https://github.com/supabase/sdk/compare/typegen/v0.3.1...typegen/v0.3.2) (2026-11-05)


### Bug Fixes

* **typegen:** bump @supabase/postgrest-typegen to 0.7.0 ([#331](https://github.com/supabase/sdk/issues/331)) ([bf6218c](https://github.com/supabase/sdk/commit/bf6218cf542f3bb85a0167ae2a5b8aeda03e9344))

## [0.3.1](https://github.com/supabase/sdk/compare/typegen/v0.3.0...typegen/v0.3.1) (2026-10-16)


### Bug Fixes

* **typegen:** bump @supabase/postgrest-typegen to 0.6.0 ([#286](https://github.com/supabase/sdk/issues/286)) ([1ba9d08](https://github.com/supabase/sdk/commit/1ba9d0885e8af769950646b4088c78a8b660c588))

## [0.3.0](https://github.com/supabase/sdk/compare/typegen/v0.2.2...typegen/v0.3.0) (2026-10-15)


### Features

* **typegen:** run the Swift generator from supabase-swift's supabase-typegen ([#264](https://github.com/supabase/sdk/issues/264)) ([3489596](https://github.com/supabase/sdk/commit/3489596e617439acb10a2d6ef0073a5ff0d3a133))


### Bug Fixes

* **typegen:** bump @supabase/postgrest-typegen to 0.5.0 ([#274](https://github.com/supabase/sdk/issues/274)) ([7b96ba0](https://github.com/supabase/sdk/commit/7b96ba037c32cb42b4920c5310ce113f171fe3e7))

## [0.2.2](https://github.com/supabase/sdk/compare/typegen/v0.2.1...typegen/v0.2.2) (2026-09-30)


### Bug Fixes

* **typegen:** bump @supabase/postgrest-typegen to 0.4.0 ([#245](https://github.com/supabase/sdk/issues/245)) ([47f5ce3](https://github.com/supabase/sdk/commit/47f5ce31ef95c8deb6f6a4e508d900c6873d20b6))

## [0.2.1](https://github.com/supabase/sdk/compare/typegen/v0.2.0...typegen/v0.2.1) (2026-09-28)


### Bug Fixes

* **typegen:** generators emit the final newline themselves, registry passes it through ([#233](https://github.com/supabase/sdk/issues/233)) ([9bf2dc8](https://github.com/supabase/sdk/commit/9bf2dc8ee2d3603a016a4085fffdc6234b0737c7))
* **typegen:** quote batch parameter delimiters and document planSpawn as the shared entry point ([#234](https://github.com/supabase/sdk/issues/234)) ([28e251d](https://github.com/supabase/sdk/commit/28e251d0ac3243c2740610cf78da5f3f2405702e))

## [0.2.0](https://github.com/supabase/sdk/compare/typegen/v0.1.2...typegen/v0.2.0) (2026-09-28)


### Features

* **typegen:** export the Windows command-line pieces so every host quotes alike ([#231](https://github.com/supabase/sdk/issues/231)) ([9d17b58](https://github.com/supabase/sdk/commit/9d17b58d8feb260d74f262e4bd5fe603865fef75))

## [0.1.2](https://github.com/supabase/sdk/compare/typegen/v0.1.1...typegen/v0.1.2) (2026-09-25)


### Bug Fixes

* **typegen:** bump @supabase/postgrest-typegen to 0.3.0 ([#227](https://github.com/supabase/sdk/issues/227)) ([1500ffa](https://github.com/supabase/sdk/commit/1500ffaf08b5a0fbc6036975f3e07dcf3f9f2399))

## [0.1.1](https://github.com/supabase/sdk/compare/typegen/v0.1.0...typegen/v0.1.1) (2026-09-25)


### Bug Fixes

* **typegen:** pin @supabase/postgrest-typegen to 0.2.5 ([#222](https://github.com/supabase/sdk/issues/222)) ([ecca7f2](https://github.com/supabase/sdk/commit/ecca7f28fad242c02a6996c207eb9c309d022cb8))

## 0.1.0 (2026-09-25)


### Features

* **typegen:** depend on the registry alone and prepare it for hosted consumers ([#213](https://github.com/supabase/sdk/issues/213)) ([ff5e98d](https://github.com/supabase/sdk/commit/ff5e98d47471c4655850ffa8d2285e8116452fff))


### Bug Fixes

* **typegen:** pin @supabase/postgrest-typegen to 0.2.4 ([#216](https://github.com/supabase/sdk/issues/216)) ([de4806e](https://github.com/supabase/sdk/commit/de4806ee13ecd8808c083b7d88b0236d1d885961))


### Miscellaneous Chores

* release 1.3.0 ([#97](https://github.com/supabase/sdk/issues/97)) ([ee2ef6e](https://github.com/supabase/sdk/commit/ee2ef6e5d2da7fb9b9676b39666ca2152d463dbc))
