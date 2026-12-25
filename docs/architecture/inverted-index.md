# Custom Inverted Index Format (Phase 6)

## Tokenization & Document Length Convention
- Text is split into lowercase ASCII alphanumeric tokens.
- Raw token positions (`0, 1, 2, ...`) are assigned before stop-word filtering so phrase adjacency in Phase 7 remains accurate when stop words sit between indexed terms.
- `doc_length` counts the number of indexed (non-stop-word) tokens stored in the index for that document; ranking in Phase 8 uses this same convention consistently.

## In-Memory Layout
- `std::unordered_map<std::string, std::vector<Posting>>` maps each normalized term to a posting list kept **sorted by `doc_id` ascending** via `std::lower_bound`.
- `std::unordered_map<uint64_t, DocumentMetadata>` tracks `doc_id`, `url`, `title`, and `doc_length`.
- Re-indexing an existing `doc_id` cleanly removes stale postings before inserting updated postings.

## Binary `.csidx` Persistence Format
1. **Header:**
   - Magic bytes: `CSIX` (4 bytes)
   - Format version: `uint32_t` (`3`, little-endian)
   - Flags: `uint32_t` (bit 0 = `remove_stop_words`)
   - `doc_count`, `total_tokens`, `total_title_tokens`, `total_headings_tokens` (`uint64_t` each)
2. **Document Table** (sorted by `doc_id`):
   - `doc_id` (`uint64_t`), `doc_length`, `title_length`, `headings_length` (LEB128 varints), `fetched_at` (`uint64_t`), `url` (varint len + UTF-8), `title` (varint len + UTF-8)
3. **Field Term & Posting Tables** (body, title, headings — each sorted lexicographically by term):
   - `term_count` (varint), followed by `term` (varint len + bytes), `posting_count` (varint)
   - Per posting: delta-encoded `doc_id` (varint), `term_frequency` (varint), `positions.size()` (varint), delta-encoded `positions` (varint)
## Integrity Footer
4. **Integrity Footer:**
   - `uint32_t` CRC32 checksum over all preceding bytes, verified before deserialization.

## Segmented Index & Manifest (`Phase 9`)
- Immutable segments are written to `seg_<NNNNNN>.csidx` via temporary-file validation and atomic `rename`.
- `manifest.csmf` (`CSMF 1`) records the published index `version`, `next_segment_id`, active segment list, and per-segment tombstone IDs.
- Updates and deletions mask older segments via tombstones without rewriting existing `.csidx` files; compaction (`merge_segments` / `compact_all`) merges sorted posting lists, drops tombstones, atomically publishes a new manifest, and defers deleting retired `.csidx` files until all active `IndexSnapshot` readers finish.
