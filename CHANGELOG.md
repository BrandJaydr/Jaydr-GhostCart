# GhostCart changelog

For current implementation and open work, see the [project status map](Docs/PROJECT-STATUS.md).

## 2026-12-12

The four team branches landed on master. This entry describes the resulting code baseline.

### Added or completed

- [Builders #176](https://github.com/BrandJaydr/Jaydr-GhostCart/pull/176) consolidated work already done on the team branch, including the AliExpress stock/price refresh and scheduled token refresh, eBay OAuth persistence, and per-tenant offer settings.
- [Design #179](https://github.com/BrandJaydr/Jaydr-GhostCart/pull/179) landed GhostCart token wiring for HeroUI and the primary button color correction.

### Fixed

- PostgreSQL pool and Redis queue initialization moved to first use, so importing the corresponding modules works without service configuration. [#167](https://github.com/BrandJaydr/Jaydr-GhostCart/pull/167), [#129](https://github.com/BrandJaydr/Jaydr-GhostCart/pull/129).
- The builder consolidation includes the eBay description formatter, scheduler and rate/usage fixes, and CSV import field handling. [#171](https://github.com/BrandJaydr/Jaydr-GhostCart/pull/171), [#169](https://github.com/BrandJaydr/Jaydr-GhostCart/pull/169), [#174](https://github.com/BrandJaydr/Jaydr-GhostCart/pull/174).
- [Sentinels #177](https://github.com/BrandJaydr/Jaydr-GhostCart/pull/177) landed the security branch history and kept the builder version of the eBay OAuth route as the consolidated implementation.

### Verification and records

- [Oracles #178](https://github.com/BrandJaydr/Jaydr-GhostCart/pull/178) landed the verification records, including the Dec 9–11 standing reports. [#168](https://github.com/BrandJaydr/Jaydr-GhostCart/pull/168), [#173](https://github.com/BrandJaydr/Jaydr-GhostCart/pull/173), [#175](https://github.com/BrandJaydr/Jaydr-GhostCart/pull/175).
- The consolidated master snapshot passed install, tests, typecheck, lint and build locally. The 29 skipped tests and live integration gaps are recorded in the [status map](Docs/PROJECT-STATUS.md#verification).