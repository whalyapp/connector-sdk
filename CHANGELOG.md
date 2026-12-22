# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- **`LOG_LEVEL` environment variable** (`error`, `warn`, `info`, `debug`; `info` when unset or unknown). Set
  `LOG_LEVEL=debug` to get back the detailed sync logs below.

### Changed

- **Quieter sync logs.** A file-based sync used to write about 150 log entries per file, most of them routine. These
  messages now log at `debug`: progress every 10 %, stream begin / flush, SCHEMA and replication-method messages,
  dataset / table "already exists", staging-table creation, GCS uploads and BigQuery load jobs, merge start, state
  load / write. `info` keeps the list of streams to sync, each stream's completion with its row count, schema changes, table
  creations, retries and the final sync summary.
- **One line per log message.** The logger no longer pretty-prints each message as a multi-line object with its own
  timestamp: an `info` message is printed alone, other levels are prefixed (`warn: …`), metadata follows as JSON on
  the same line, and an error's stack goes on the next lines.

## [0.4.1]

### Fixed

- **An APPEND sync is now written to the destination table in one go.** Above 1,000,000 batched rows the target
  flushes its streams; each flush used to INSERT its batch into the destination table, so a sync of several million
  rows was visible half-written for the whole loading time, every row carrying the same `_wly_synced_at`. A model
  reading `max(_wly_synced_at)` then saw a partial snapshot, without any error. Intermediate batches of APPEND streams
  now pile up in the `<table>_temp` staging table (`WRITE_APPEND`), and the destination receives the whole sync in a
  single `INSERT … SELECT` at the final load. INCREMENTAL, LOG_BASED and FULL_TABLE streams are unchanged.
  - While rows wait in a staging table, intermediate flushes no longer save the state: it is saved after the final
    load, so a crash cannot checkpoint rows that never reached the destination.
  - A schema change on a stream with staged rows commits them first, the staging table having the previous schema.
  - `StreamWarehouseSyncService.loadStreamInStagingArea` takes an optional `{ append }` argument (custom targets must
    accept it).

## [0.4.0]

### Added

- **Input of a Whaly FileUpload run, for jobs fed by email.** A FileUpload job can now receive files from an inbound
  email: one run per email, carrying every kept attachment.
  - `getInputFiles()` returns the run's files: `WLY_FILE_URIS` for email runs, `[FILE_URI]` for manual uploads. A
    transformer written against it handles both. Single-attachment emails also keep working through `FILE_URI`.
  - `getEmailMetadata()` returns the sender, subject and receive time of the email that started the run.
  - `getRunTrigger()` returns `MANUAL`, `EMAIL` or `REPLAY`.
  - `VariableExtractors.emailSubject(regex)` turns named groups of the email subject into variables, for reports
    whose date only appears in the subject.

### Changed

- `processFileStreams()` wraps a stream failure in `FileProcessingError`, naming the file and stream that failed. The
  original error is kept as `cause`.

## [0.3.13]

### Changed

- **Progress logging is now percentage-based and configurable.** During a stream sync, the
  `⏳ ... records synced so far` log was previously emitted every 1000 records, which is very noisy on
  large files. It now behaves as follows:
  - When the total number of rows is known (`totalRows` set), the log is emitted once per step of
    progress (default every 10%), i.e. at most ~10 lines per stream.
  - When the total is unknown, it falls back to a coarse fixed interval (default every 100,000 records).
  - Both thresholds are overridable via environment variables:
    - `PROGRESS_LOG_PERCENT_STEP` (1-100, default `10`)
    - `PROGRESS_LOG_FALLBACK_INTERVAL` (rows, > 0, default `100000`)
  - Invalid or unset values fall back to the defaults. This change is backward compatible (no API change).

## [0.3.12]

### Added

- **Document source scoping** for the document pipeline (`WhalyDocumentService`). A document connector maps to
  exactly one document source, and all of its operations are scoped to that source:
  - New **required** `documentSourceId: string` field on `WhalyDocumentServiceConfig`.
  - `listAllDocuments()` filters on the source via the API's `document_source_id` query param, so the
    reconciliation (create / update / **delete**) never touches documents from other sources.
  - Created and updated documents are always attached to the configured source (`document_source_id` is
    injected by the service on POST/PUT).
  - Added the `document_source_id` field to the `WhalyDocument` type.

### Changed

- **BREAKING**: `WhalyDocumentServiceConfig.documentSourceId` is now required. Any code constructing a
  `WhalyDocumentService` / `WhalyDocumentTarget` must provide the document source ID it manages.

## [0.3.0] - 2025-02-10

### Added

- **`APPEND` Replication Method**: New `ReplicationMethod.APPEND` for accumulating incoming data without touching existing rows
  - Pure `INSERT INTO ... SELECT ... FROM staging` query — no truncate, no merge, no deduplication
  - Does not require primary keys (unlike `INCREMENTAL`)
  - Supports intermediate batch flushing (>1M rows) to avoid memory pressure
  - Added `abstract getAppendQueries()` to `StreamWarehouseSyncService` and implemented it in `BigQueryDBSync`

- **File Processing Module**: Complete file processing system for Excel and CSV files
  - `FileStream` and `FileTap` classes that integrate file processing into the Tap → Stream → Target pipeline
  - `ExcelSingleSheetExtractionConfig` for declarative column mapping from Excel sheets
  - `ExcelCustomExtractorConfig` for custom workbook processing via processor functions
  - `ExcelExtractionConfigBuilder` fluent builder for Excel configurations
  - `CsvFileConfig` with support for custom separators, encodings (via iconv-lite), BOM stripping, and field transformers
  - Both dict-style (keyed by header name) and array-style (positional) CSV field definitions
  - `createExcelStreamConfig()` and `createCsvStreamConfig()` helper functions
  - `processFileStreams()` for sequential file processing without the full Tap lifecycle
  - Schema auto-generation from field configs via `excelFieldsToJsonSchema()` and `csvFieldsToJsonSchema()`
  - Primary key extraction from field definitions
  - `FilePatterns` utility class for filename validation (`startsWith`, `regex`, `and`, `or`)
  - `VariableExtractors` utility class for extracting variables from filenames
  - Derived fields support: inject variables extracted from filenames or workbook metadata into output columns
  - Excel utility functions: `excelColumnToIndex`, `indexToExcelColumn`, `parseCellReference`, `createCellReference`, etc.
  - `findAllMatchingConfigs()` to match filenames against an array of extraction configs
  - `validateExcelConfig()` for config validation
  - CSV writing utilities: `writeDataToCsv()` and `writeGeneratorToCSV()` (with 10k-row batching)
  - CSV header validation with hex-level debugging for encoding issues

- **Cloud Storage Service**: `CloudStorageService` class for Google Cloud Storage integration
  - File listing, downloading, and uploading
  - Marker-file-based tracking to prevent reprocessing (`.processed` suffix)
  - Configurable file extension filtering

- **SFTP Service**: Re-exported `SftpClient` and `SftpConnectOptions` from ssh2-sftp-client

- **Archive Extraction**: `unzip()` utility supporting ZIP, TAR, GZ, and BZ2 via the `decompress` library

### Changed

- **`keyProperties` validation relaxed**: `APPEND` streams are now allowed to have empty `keyProperties` since no merge/upsert is performed

### Removed

- **`appendOnly` flag**: Removed the unused `appendOnly?: boolean` field from `FileStreamBaseConfig` — superseded by `ReplicationMethod.APPEND`

### Dependencies Added

- `xlsx` (0.20.3) - Excel file reading
- `csv-parser` (3.2.0) - CSV parsing
- `csv-writer` (1.6.0) - CSV writing
- `iconv-lite` (0.6.3) - Character encoding conversion
- `ssh2-sftp-client` (12.0.0) - SFTP client
- `decompress` (4.2.1) - Archive extraction

## [0.2.0] - 2024-11-10

### Added

- **State Provider System**: Introduced a new state provider abstraction with `StateProvider` interface and `StateHolder` type
- **GCS State Provider**: Added Google Cloud Storage state provider implementation (`GCSStateProvider`) for managing connector state in GCS buckets
- **GCS Service Utilities**: Added utility functions for reading and writing objects to Google Cloud Storage
- **Replication Model**: Added `ReplicationMethod` enum (`INCREMENTAL`, `FULL_TABLE`) in a dedicated `replication.ts` module
- **Enhanced Exports**: Improved module organization with clearer section comments for Taps, State Providers, and Targets

### Changed

- **Date Library Migration**: Replaced `moment` with `dayjs` for date/time operations (smaller bundle size, better performance)
- **StateService API**: 
  - `setBookmark()` now accepts `StreamState` instead of `moment.Moment`
  - `setBookmarkSignpostV2()` renamed to `setBookmarkSignpost()`
  - Removed deprecated `setBookmark()` method that accepted `moment.Moment`
  - Removed deprecated `getBookmark()` method that returned `moment.Moment`
- **Metadata Model**: Significantly simplified metadata implementation, moved `StreamId` type definition to `metadata.ts`
- **Module Organization**: Improved code organization with better separation of concerns

### Removed

- **Resolver System**: Removed resolver functionality including:
  - `Resolver` model and service
  - Local file resolver implementation
  - Schema hooks for resolvers
- **Relationship System**: Removed relationship management functionality:
  - `Relationship` model
  - Relationship service
- **Catalog Model**: Removed standalone `Catalog` model (functionality integrated elsewhere)
- **Models Module**: Removed generic `models.ts` module (types moved to specific modules)

### Migration

See [MIGRATION.md](./MIGRATION.md) for detailed migration instructions from 0.1.1 to 0.2.0.

## [0.1.1] - Previous Release

Initial release of the connector SDK.

