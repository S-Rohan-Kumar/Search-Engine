#pragma once

#include "crawlscope/inverted_index.hpp"
#include "crawlscope/query_engine.hpp"
#include <cstdint>
#include <filesystem>
#include <memory>
#include <mutex>
#include <string>
#include <string_view>
#include <unordered_set>
#include <vector>

namespace crawlscope {

struct LoadedSegment {
    uint64_t segment_id = 0;
    std::string filename;
    std::shared_ptr<const InvertedIndex> index;
    std::unordered_set<uint64_t> tombstones;
};

struct IndexSnapshot {
    uint64_t version = 0;
    std::vector<LoadedSegment> segments;

    uint64_t live_document_count() const;
    std::size_t segment_count() const;
    bool contains_segment_file(std::string_view filename) const;
};

struct SegmentStats {
    uint64_t version = 0;
    std::size_t segment_count = 0;
    uint64_t live_documents = 0;
    uint64_t tombstone_count = 0;
    std::size_t retired_pending_count = 0;
};

class SegmentManager {
public:
    explicit SegmentManager(
        std::filesystem::path index_dir,
        bool remove_stop_words = true
    );

    uint64_t publish_segment(const std::vector<DocumentInput>& docs);
    uint64_t delete_document(uint64_t doc_id);
    uint64_t delete_documents(const std::vector<uint64_t>& doc_ids);
    uint64_t merge_segments(const std::vector<uint64_t>& segment_ids);
    uint64_t compact_all();

    std::size_t retire_unused_segments();
    std::shared_ptr<const IndexSnapshot> acquire_snapshot() const;
    SegmentStats stats() const;

    SearchResponse search(
        std::string_view query,
        const QueryOptions& options = {}
    ) const;

private:
    std::filesystem::path index_dir_;
    std::filesystem::path manifest_path_;
    bool remove_stop_words_;
    uint64_t next_segment_id_ = 1;

    mutable std::mutex mutex_;
    std::shared_ptr<const IndexSnapshot> current_snapshot_;
    mutable std::vector<std::weak_ptr<const IndexSnapshot>> active_readers_;
    std::vector<std::string> retired_files_;

    void load_from_disk();
    void write_manifest_atomic(const IndexSnapshot& snapshot) const;
    std::string make_segment_filename(uint64_t segment_id) const;
    std::size_t retire_unused_segments_locked();
    void prune_expired_readers_locked() const;
    bool is_file_in_use_locked(std::string_view filename) const;
};

}
